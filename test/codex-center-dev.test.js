'use strict';
require('./test-isolation');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { discoverDevProjects } = require('../lib/codex-center-dev-discovery');
const { readStore } = require('../lib/codex-center-store');
const { projectBranches } = require('../lib/codex-center-git');
const { createCenterServer } = require('../lib/codex-center-service');
const { threadActivity } = require('../lib/codex-center-threads');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-dev-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('DEV discovers linked worktrees and preserves local metadata on repeat scans', t => {
  const root = fixture(t);
  const projects = path.join(root, 'projects');
  const repo = path.join(projects, 'example');
  const linked = path.join(root, 'linked');
  fs.mkdirSync(repo, { recursive: true });
  function git(args) {
    const result = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  git(['init', '-b', 'main']);
  git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'initial']);
  git(['worktree', 'add', '-b', 'feature', linked]);
  const storePath = path.join(root, 'state', 'store.json');
  const loc = { home: root, configHome: path.join(root, '.config'), cacheHome: path.join(root, '.cache'),
    dataHome: path.join(root, '.local', 'share'), registry: path.join(root, 'instances.json') };
  const options = { storePath, roots: [projects], loc };
  assert.deepEqual(discoverDevProjects(options), { projectsAdded: 1, worktreesAdded: 2 });
  assert.equal(readStore(storePath).worktrees.length, 2);
  const projectId = readStore(storePath).projects[0].id;
  assert.deepEqual(projectBranches(projectId, storePath).branches.map(branch => branch.name).sort(), ['feature', 'main']);
  assert.deepEqual(discoverDevProjects(options), { projectsAdded: 0, worktreesAdded: 0 });
});

test('DEV rejects external actions and never starts observers', async () => {
  let opened = false;
  const service = createCenterServer({ port: 0, sourceReadOnly: true, observe: true,
    snapshotReader: () => ({ generatedAt: new Date().toISOString() }),
    opener: () => { opened = true; throw new Error('unexpected'); } });
  const url = await service.listen();
  try {
    const boot = await (await fetch(url + 'api/bootstrap')).json();
    assert.equal(boot.sourceReadOnly, true);
    for (const route of ['api/accounts/switch', 'api/instances/default/open', 'api/threads/test/open']) {
      const response = await fetch(url + route, { method: 'POST',
        headers: { 'content-type': 'application/json', 'x-codex-center-token': boot.token }, body: '{}' });
      assert.equal(response.status, 403);
      assert.equal((await response.json()).error, 'DEV_SOURCE_READ_ONLY');
    }
    assert.equal(opened, false);
  } finally { await service.close(); }
});

test('stale observer cannot report an active turn as currently running', () => {
  const state = { activeTurns: { turn: { threadId: 'thread', startedAtMs: 100 } } };
  assert.equal(threadActivity('thread', state, { healthy: false, heartbeatAtMs: 100 }).state, 'unknown');
  assert.equal(threadActivity('thread', state, { healthy: true }, 100).state, 'running');
});
