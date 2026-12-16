'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { git, worktreeIdFor } = require('./codex-center');
const { readStore, defaultStorePath } = require('./codex-center-store');

function runGit(directory, args, { binary = 'git', timeout = 5000 } = {}) {
  const result = spawnSync(binary, ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-C', directory, ...args], { encoding: 'utf8', timeout,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  if (result.error || result.signal) return { ok: false, error: result.error?.code || 'GIT_TIMEOUT' };
  return { ok: result.status === 0, status: result.status, stdout: result.stdout || '' };
}

function parseWorktreeList(output) {
  const records = [];
  let current = null;
  for (const token of output.split('\0')) {
    if (!token) {
      if (current) records.push(current);
      current = null;
      continue;
    }
    const split = token.indexOf(' ');
    const key = split < 0 ? token : token.slice(0, split);
    const value = split < 0 ? '' : token.slice(split + 1);
    if (key === 'worktree') {
      if (current) records.push(current);
      current = { path: value, head: null, branchRef: null, detached: false, bare: false, locked: false, prunable: false };
    } else if (current && key === 'HEAD') current.head = value || null;
    else if (current && key === 'branch') current.branchRef = value || null;
    else if (current && key === 'detached') current.detached = true;
    else if (current && key === 'bare') current.bare = true;
    else if (current && key === 'locked') current.locked = true;
    else if (current && key === 'prunable') current.prunable = true;
  }
  if (current) records.push(current);
  return records;
}

function statusCounts(directory) {
  const result = runGit(directory, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  if (!result.ok) return { known: false, error: result.error || 'GIT_STATUS_UNAVAILABLE' };
  let trackedChanges = 0;
  let untrackedFiles = 0;
  let conflicts = 0;
  const entries = result.stdout.split('\0');
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry) continue;
    const code = entry.slice(0, 2);
    if (code === '??') untrackedFiles += 1;
    else trackedChanges += 1;
    if (/[U]/.test(code) || code === 'AA' || code === 'DD') conflicts += 1;
    // Rename/copy records contain a second NUL-delimited path; it is not a
    // separate changed file for the summary count.
    if ((code.includes('R') || code.includes('C')) && entries[index + 1]) index += 1;
  }
  return { known: true, trackedChanges, untrackedFiles, conflicts,
    dirty: trackedChanges + untrackedFiles > 0 };
}

function refTarget(project, branch) {
  if (!branch) return null;
  if (!/^[A-Za-z0-9._/-]{1,160}$/.test(branch) || branch.includes('..') || branch.startsWith('-')) return null;
  const candidates = branch.startsWith('refs/') ? [branch] :
    branch.startsWith('origin/') ? [`refs/remotes/${branch}`, branch] : [`refs/heads/${branch}`, branch];
  for (const ref of candidates) {
    const result = runGit(project.path, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]);
    if (result.ok && /^[a-f0-9]{40,64}$/i.test(result.stdout.trim())) return { ref, sha: result.stdout.trim() };
  }
  return null;
}

function integration(project, directory, branch) {
  const target = refTarget(project, branch);
  if (!target) return { state: 'unknown', targetBranch: branch || null, targetRef: null, source: 'local-git-ref' };
  const result = runGit(directory, ['merge-base', '--is-ancestor', 'HEAD', target.ref]);
  if (result.ok) return { state: 'integrated', targetBranch: branch, targetRef: target.ref, targetSha: target.sha, source: 'git-ancestry' };
  if (result.status === 1) return { state: 'not-integrated', targetBranch: branch, targetRef: target.ref, targetSha: target.sha, source: 'git-ancestry' };
  return { state: 'unknown', targetBranch: branch, targetRef: target.ref, source: 'git-ancestry' };
}

function diskUsage(directory) {
  const result = spawnSync('du', ['-sk', '--', directory], { encoding: 'utf8', timeout: 10000,
    maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  if (result.error || result.status !== 0) return { bytes: null, measuredAt: new Date().toISOString(), method: 'du -sk', error: 'DISK_USAGE_UNKNOWN' };
  const kibibytes = Number(result.stdout.trim().split(/\s+/)[0]);
  return { bytes: Number.isFinite(kibibytes) ? kibibytes * 1024 : null,
    measuredAt: new Date().toISOString(), method: 'du -sk', includesIgnoredFiles: true };
}

function inspectWorktree(project, entry, store, { includeDiskUsage = true } = {}) {
  const directory = path.resolve(entry.path);
  if (!fs.existsSync(directory)) return { path: directory, state: 'missing', status: 'unknown' };
  let canonical;
  try { canonical = fs.realpathSync(directory); } catch { canonical = directory; }
  const id = worktreeIdFor(canonical);
  const registered = store.worktrees.find(value => value.id === id) || null;
  const tasks = store.tasks.filter(value => value.worktreeId === id);
  const reservation = store.reservations.find(value => value.worktreeId === id && value.status !== 'released') || null;
  let branch = null;
  if (entry.branchRef?.startsWith('refs/heads/')) branch = entry.branchRef.slice('refs/heads/'.length);
  const counts = statusCounts(canonical);
  const protectedBranches = new Set(project.protectedBranches || []);
  const protectedCheckout = Boolean(branch && protectedBranches.has(branch));
  const dev = integration(project, canonical, project.developmentBranch);
  const prod = integration(project, canonical, project.productionBranch);
  const disk = includeDiskUsage ? diskUsage(canonical) : { bytes: null, measuredAt: null, method: 'not-requested' };
  const reviewReasons = [];
  if (!counts.known) reviewReasons.push('git status unknown');
  else if (counts.dirty) reviewReasons.push('uncommitted or untracked changes');
  if (protectedCheckout) reviewReasons.push('protected branch');
  if (reservation) reviewReasons.push(reservation.status === 'needs-review' ? 'reservation needs review' : 'active reservation');
  if (tasks.some(task => !['done', 'cancelled'].includes(task.status))) reviewReasons.push('task not closed');
  if (dev.state !== 'integrated' && project.developmentBranch) reviewReasons.push('development integration unknown or absent');
  if (prod.state !== 'integrated' && project.productionBranch) reviewReasons.push('production integration unknown or absent');
  // Process ownership, Desktop read state, Quire state, and ignored-file policy
  // are not verified here. Even a clean, integrated row can never be marked safe.
  reviewReasons.push('thread/process/Quire cleanup review not implemented');
  return {
    id, projectId: project.id, projectName: project.name, path: canonical,
    branch, head: entry.head || null, detached: entry.detached === true,
    locked: entry.locked === true, prunable: entry.prunable === true,
    registered: Boolean(registered), baseBranch: registered?.baseBranch || null,
    threadIds: registered?.codexThreadIds || [],
    taskIds: tasks.map(task => task.id),
    reservation: reservation ? { id: reservation.id, taskId: reservation.taskId,
      status: reservation.status, lastConfirmedAt: reservation.lastConfirmedAt || null,
      reviewReason: reservation.reviewReason || null } : null,
    status: counts.known ? (counts.dirty ? 'dirty' : 'clean') : 'unknown',
    changes: counts,
    commitsAheadOfDevelopment: project.developmentBranch
      ? (() => {
          const target = refTarget(project, project.developmentBranch);
          if (!target) return null;
          const count = runGit(canonical, ['rev-list', '--left-right', '--count', `${target.ref}...HEAD`]);
          if (!count.ok) return null;
          const values = count.stdout.trim().split(/\s+/).map(Number);
          return Number.isFinite(values[1]) ? values[1] : null;
        })() : null,
    integration: { development: dev, production: prod },
    protectedCheckout,
    disk,
    cleanup: { candidateForManualReview: !protectedCheckout && counts.known && !counts.dirty &&
        !reservation && tasks.every(task => ['done', 'cancelled'].includes(task.status)) &&
        (!project.developmentBranch || dev.state === 'integrated') &&
        (!project.productionBranch || prod.state === 'integrated'),
      safeToDelete: false,
      reviewReasons },
    source: 'git-worktree-list',
  };
}

function projectWorktrees({ filename = defaultStorePath(), includeDiskUsage = true, projectId = null } = {}) {
  const store = readStore(filename);
  const output = [];
  const errors = [];
  for (const project of store.projects) {
    if (projectId && project.id !== projectId) continue;
    const listed = runGit(project.path, ['worktree', 'list', '--porcelain', '-z']);
    if (!listed.ok) { errors.push({ projectId: project.id, error: listed.error || 'GIT_WORKTREE_LIST_FAILED' }); continue; }
    for (const entry of parseWorktreeList(listed.stdout)) {
      if (entry.bare) continue;
      output.push(inspectWorktree(project, entry, store, { includeDiskUsage }));
    }
  }
  return { worktrees: output, errors, generatedAt: new Date().toISOString() };
}

function projectBranches(projectId, filename = defaultStorePath()) {
  const project = readStore(filename).projects.find(item => item.id === projectId);
  if (!project) return { available: false, branches: [] };
  const result = runGit(project.path, ['for-each-ref',
    '--format=%(refname)%00%(objectname)%00%(upstream:short)%00%(symref)', 'refs/heads', 'refs/remotes']);
  if (!result.ok) return { available: false, branches: [] };
  const branches = result.stdout.split('\n').filter(Boolean).map(line => line.split('\0'))
    .filter(([ref, , , symbolic]) => ref && !symbolic)
    .map(([ref, head, upstream]) => ({
      name: ref.replace(/^refs\/(heads|remotes)\//, ''),
      remote: ref.startsWith('refs/remotes/'), head, upstream: upstream || null,
    }));
  return { available: true, branches };
}

module.exports = { runGit, parseWorktreeList, statusCounts, refTarget, integration, diskUsage,
  inspectWorktree, projectWorktrees, projectBranches };
