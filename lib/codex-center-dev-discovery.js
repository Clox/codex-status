'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { readStore, transact } = require('./codex-center-store');
const { worktreeIdFor } = require('./codex-center');
const { runGit, parseWorktreeList } = require('./codex-center-git');
const { readThreads } = require('./codex-center-threads');

function realDirectory(value) {
  try { return fs.statSync(value).isDirectory() ? fs.realpathSync(value) : null; }
  catch { return null; }
}

// Discover repository roots and linked worktrees using local Git metadata only.
// Existing center records are retained, including any user annotations.
function discoverDevProjects({ storePath, roots = [], loc } = {}) {
  const store = readStore(storePath);
  const candidates = new Set(store.projects.map(project => project.path));
  for (const root of roots) {
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (entry.isDirectory()) candidates.add(path.join(root, entry.name));
      }
    } catch {}
  }
  try {
    for (const thread of readThreads({ loc, storePath }).threads) if (thread.cwd) candidates.add(thread.cwd);
  } catch {}
  const known = new Map(store.projects.map(project => [project.gitCommonDir, project]));
  const visited = new Set();
  const found = [];
  const stamp = new Date().toISOString();
  for (const candidate of candidates) {
    const directory = realDirectory(candidate);
    if (!directory) continue;
    const common = runGit(directory, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    if (!common.ok) continue;
    const commonDir = realDirectory(common.stdout.trim());
    if (!commonDir) continue;
    // One listing per common Git directory, even when several checkouts were found.
    if (visited.has(commonDir)) continue;
    visited.add(commonDir);
    const listing = runGit(directory, ['worktree', 'list', '--porcelain', '-z']);
    if (!listing.ok) continue;
    const entries = parseWorktreeList(listing.stdout).filter(entry => !entry.bare);
    const root = realDirectory(entries[0]?.path || directory);
    if (!root || !entries.length) continue;
    const slug = path.basename(root).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'project';
    const hash = crypto.createHash('sha256').update(commonDir).digest('hex').slice(0, 10);
    const id = `${slug}-${hash}`;
    const project = known.get(commonDir) || { id, name: path.basename(root), path: root, gitCommonDir: commonDir,
      developmentBranch: null, productionBranch: null, protectedBranches: [], deploymentCheck: null,
      testCommand: null, quireAdapter: 'disabled', createdAt: stamp, updatedAt: stamp };
    if (!known.has(commonDir) || entries.some(entry => {
      const directory = realDirectory(entry.path);
      return directory && !store.worktrees.some(item => item.id === worktreeIdFor(directory));
    })) found.push({ project, entries });
  }
  if (!found.length) return { projectsAdded: 0, worktreesAdded: 0 };
  return transact(storePath, next => {
    let projectsAdded = 0;
    let worktreesAdded = 0;
    for (const { project, entries } of found) {
      const existing = next.projects.find(item => item.gitCommonDir === project.gitCommonDir);
      if (!existing) {
        if (next.projects.some(item => item.id === project.id)) continue;
        next.projects.push(project);
        projectsAdded++;
      }
      for (const entry of entries) {
        const directory = realDirectory(entry.path);
        if (!directory) continue;
        const id = worktreeIdFor(directory);
        if (next.worktrees.some(item => item.id === id)) continue;
        next.worktrees.push({ id, projectId: project.id, path: directory,
          branch: entry.branchRef?.replace(/^refs\/heads\//, '') || null, baseBranch: null,
          codexThreadIds: [], source: 'git-worktree-list', createdAt: stamp, updatedAt: stamp });
        worktreesAdded++;
      }
    }
    return { projectsAdded, worktreesAdded };
  }).result;
}

module.exports = { discoverDevProjects };
