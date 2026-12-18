#!/usr/bin/env node
'use strict';

const { spawnSync } = require('node:child_process');
const { locations } = require('../lib/codex-instances');
const { serviceStatus } = require('../lib/codex-center-capabilities');
const { readStore } = require('../lib/codex-center-store');
const { projectWorktrees } = require('../lib/codex-center-git');
const { discoverDevProjects } = require('../lib/codex-center-dev-discovery');
const path = require('node:path');

try { process.setPriority(10); } catch {}
const storePath = process.env.CODEX_CENTER_STORE;
try {
  if (process.argv[2] === 'inventory') {
    const loc = locations();
    discoverDevProjects({ storePath, loc, roots: [path.join(loc.home, 'projects')] });
    const result = projectWorktrees({ filename: storePath, includeDiskUsage: false });
    process.send?.({ ...result, services: serviceStatus(), updatedAt: Date.now() });
  } else if (process.argv[2] === 'disk') {
    const project = readStore(storePath).projects.find(p => p.id === process.argv[4]);
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    const measure = (directory, excludeGit) => {
      const result = spawnSync('du', ['-sk', ...(excludeGit ? ['--exclude=.git'] : []), '--', directory],
        { encoding: 'utf8', timeout: 120000, maxBuffer: 1024 * 1024 });
      const value = Number(result.stdout?.trim().split(/\s+/)[0]);
      return result.status === 0 && Number.isFinite(value) ? value * 1024 : null;
    };
    process.send?.({ checkoutBytes: measure(process.argv[3], true), gitCommonBytes: measure(project.gitCommonDir, false),
      method: 'du -sk', excludesGit: true });
  }
} catch (error) {
  if (process.argv[2] === 'inventory') process.send?.({ worktrees: [], errors: [{ error: 'INVENTORY_FAILED' }], updatedAt: Date.now() });
}
