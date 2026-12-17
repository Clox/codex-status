'use strict';
require('./test-isolation');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const test = require('node:test');
const root = path.join(__dirname, '..');
const { defaultStorePath, readStore, normalizeStore, transact } = require('../lib/codex-center-store');
const {
  addProject, createTask, registerWorktree, reserveWorktree, confirmReservation,
  flagReservationForReview, releaseReservation, resumeTask, setTaskStatus,
  recordIntegration, recordDeployment,
} = require('../lib/codex-center');
const { projectWorktrees } = require('../lib/codex-center-git');
const { readThreadDatabase, threadActivity } = require('../lib/codex-center-threads');
const { readyTasks, createQuireAdapter } = require('../lib/codex-center-queue');
const { createCenterServer } = require('../lib/codex-center-service');

function tempDirectory(t, prefix = 'codex-center-test-') {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function createGitProject(directory) {
  fs.mkdirSync(directory, { recursive: true });
  const run = args => {
    const result = spawnSync('git', ['-C', directory, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return result.stdout.trim();
  };
  run(['init', '-b', 'main']);
  run(['config', 'user.name', 'Codex Center Test']);
  run(['config', 'user.email', 'codex-center-test@example.invalid']);
  fs.writeFileSync(path.join(directory, 'README.md'), 'fixture\n');
  run(['add', 'README.md']);
  run(['commit', '-m', 'initial']);
  return run;
}

function fakeLocations(home) {
  const configHome = path.join(home, '.config');
  const cacheHome = path.join(home, '.cache');
  const dataHome = path.join(home, '.local', 'share');
  return { home, configHome, cacheHome, dataHome,
    registry: path.join(configHome, 'codex-status', 'instances.json'),
    legacyConfig: path.join(configHome, 'codex-account-switcher', 'accounts.conf') };
}

function runNodeChild(args, env = process.env) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('close', code => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }));
  });
}

test('store uses a versioned migration, private atomic writes, and rejects future schemas', t => {
  assert.deepEqual(normalizeStore({ version: 0 }), {
    version: 1, projects: [], tasks: [], worktrees: [], reservations: [], reviews: [], integrations: [], deployments: [],
    tests: [], handoffs: [], releasePlans: [],
  });
  assert.throws(() => normalizeStore({ version: 99 }), /CENTER_STORE_NEWER_VERSION/);
  const directory = tempDirectory(t);
  const filename = path.join(directory, 'private', 'store.json');
  transact(filename, store => { store.projects.push({ id: 'alpha', name: 'Alpha', path: directory, createdAt: new Date().toISOString() }); });
  assert.equal(fs.statSync(filename).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(filename)).mode & 0o777, 0o700);
  const before = fs.readFileSync(filename, 'utf8');
  assert.throws(() => transact(filename, store => { store.projects.push({ id: 'alpha', createdAt: 'now' }); }), /CENTER_STORE_DUPLICATE_ID/);
  assert.equal(fs.readFileSync(filename, 'utf8'), before);
});

test('store transactions serialize concurrent reservation writers', async t => {
  const directory = tempDirectory(t);
  const filename = path.join(directory, 'store.json');
  const repo = path.join(directory, 'repo');
  const run = createGitProject(repo);
  const worktreePath = path.join(directory, 'worktree');
  run(['worktree', 'add', '-b', 'codex/parallel', worktreePath, 'HEAD']);
  const project = addProject({ id: 'parallel', name: 'Parallel', path: repo }, filename);
  const worktree = registerWorktree({ projectId: project.id, path: worktreePath }, filename);
  const code = `const c=require(${JSON.stringify(path.join(root, 'lib', 'codex-center.js'))});
    try { const r=c.reserveWorktree({worktreeId:process.argv[1]},process.argv[2]); process.stdout.write('won:'+r.id); }
    catch(e) { if (e.message.startsWith('WORKTREE_RESERVED:')) process.stdout.write('busy'); else { process.stderr.write(e.message); process.exitCode=2; } }`;
  const [left, right] = await Promise.all([
    runNodeChild(['-e', code, worktree.id, filename]),
    runNodeChild(['-e', code, worktree.id, filename]),
  ]);
  assert.equal(left.code, 0, left.stderr);
  assert.equal(right.code, 0, right.stderr);
  assert.deepEqual([left.stdout === 'busy', right.stdout === 'busy'].sort(), [false, true]);
  const current = readStore(filename).reservations.filter(value => ['active', 'needs-review'].includes(value.status));
  assert.equal(current.length, 1);
});

test('task, review, integration, and deployment records remain separate from turn and reservation lifecycle', t => {
  const directory = tempDirectory(t);
  const filename = path.join(directory, 'store.json');
  const repo = path.join(directory, 'repo');
  const run = createGitProject(repo);
  const project = addProject({ id: 'sample', name: 'Sample', path: repo, developmentBranch: 'main',
    productionBranch: 'release', protectedBranches: ['main'] }, filename);
  const task = createTask({ id: 'issue-42', projectId: project.id, title: 'Review the result', quireId: 'Q-42' }, filename);
  const worktreePath = path.join(directory, 'worktree');
  run(['worktree', 'add', '-b', 'codex/issue-42', worktreePath, 'HEAD']);
  fs.writeFileSync(path.join(worktreePath, 'draft.txt'), 'untracked edit\n');
  const worktree = registerWorktree({ projectId: project.id, path: worktreePath, taskId: task.id,
    codexThreadIds: ['thread-synthetic-1'] }, filename);
  const reservation = reserveWorktree({ worktreeId: worktree.id, taskId: task.id,
    owner: { threadId: 'thread-synthetic-1', instanceId: 'default' } }, filename);
  assert.throws(() => reserveWorktree({ worktreeId: worktree.id, taskId: 'issue-42' }, filename), /WORKTREE_RESERVED/);
  confirmReservation(reservation.id, filename);
  const stillHeld = readStore(filename).reservations.find(value => value.id === reservation.id);
  assert.equal(stillHeld.status, 'active');
  flagReservationForReview(reservation.id, 'Owner changed', filename);
  assert.equal(readStore(filename).reservations.find(value => value.id === reservation.id).status, 'needs-review');
  assert.throws(() => releaseReservation(reservation.id, 'wrong-id', 'reviewer', filename), /RESERVATION_CONFIRMATION_REQUIRED/);
  releaseReservation(reservation.id, reservation.id, 'reviewer', filename);
  assert.equal(readStore(filename).tasks.find(value => value.id === task.id).status, 'in-progress');
  const resumed = resumeTask(task.id, { threadId: 'thread-synthetic-1' }, filename);
  assert.equal(resumed.reservation.status, 'active');
  releaseReservation(resumed.reservation.id, resumed.reservation.id, 'reviewer', filename);
  setTaskStatus(task.id, 'review', { reason: 'Changes inspected', actor: 'reviewer' }, filename);
  assert.throws(() => setTaskStatus(task.id, 'done', {}, filename), /TASK_COMPLETION_CONFIRMATION_REQUIRED/);
  setTaskStatus(task.id, 'done', { confirmation: 'DONE issue-42', actor: 'reviewer' }, filename);
  const state = readStore(filename);
  assert.equal(state.tasks.find(value => value.id === task.id).status, 'done');
  assert.equal(state.reviews.length, 1);
  assert.equal(state.reviews[0].status, 'accepted');
  const integrated = recordIntegration({ projectId: project.id, worktreeId: worktree.id,
    targetBranch: 'main', revision: 'abc123', state: 'integrated', source: 'manual-review' }, filename);
  const deployment = recordDeployment({ projectId: project.id, environment: 'DEV', revision: 'abc123',
    state: 'unknown', source: 'not-queried' }, filename);
  assert.equal(integrated.state, 'integrated');
  assert.equal(deployment.environment, 'DEV');
  const scan = projectWorktrees({ filename, includeDiskUsage: false });
  const measured = scan.worktrees.find(value => value.path === fs.realpathSync(worktreePath));
  assert.equal(measured.status, 'dirty');
  assert.equal(measured.integration.development.state, 'integrated');
  assert.equal(measured.integration.production.state, 'unknown');
  assert.equal(measured.cleanup.safeToDelete, false);
});

test('thread reader uses read-only metadata and keeps read state unknown', t => {
  const directory = tempDirectory(t);
  const codexHome = path.join(directory, 'codex-home');
  fs.mkdirSync(codexHome, { recursive: true });
  const database = path.join(codexHome, 'state_5.sqlite');
  const script = `import sqlite3,sys
c=sqlite3.connect(sys.argv[1])
c.executescript('''create table projects(id text primary key,name text); create table threads(id text primary key,title text,name text,cwd text,git_branch text,git_sha text,updated_at_ms integer,updated_at integer,archived integer,project_id text,preview text,first_user_message text); create table thread_read_receipts(thread_id text primary key,first_unread_turn text,revision text,last_published_turn text); insert into projects values ('p','Sample'); insert into threads values ('t-1','Synthetic title','', '/tmp/sample','main','abcdef',1700000000000,1700000000,0,'p','private preview','private first message'); insert into thread_read_receipts values ('t-1','turn-secret','rev','last');''')
c.commit(); c.close()`;
  const built = spawnSync('python3', ['-c', script, database], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const result = readThreadDatabase(codexHome, 10);
  assert.equal(result.available, true);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].receiptSignal, 'receipt-present');
  assert.equal(Object.hasOwn(result.rows[0], 'preview'), false);
  assert.equal(Object.hasOwn(result.rows[0], 'first_user_message'), false);
  assert.equal(JSON.stringify(result).includes('private preview'), false);
  const activity = threadActivity('t-1', { activeTurns: {}, interruptedTurns: {}, terminalTurns: [] }, { healthy: true });
  assert.equal(activity.state, 'unknown');
});

test('queue readiness and Quire simulation never call a remote adapter', async () => {
  const tasks = [
    { id: 'base', status: 'done', priority: 'normal', dependsOn: [] },
    { id: 'urgent', status: 'ready', priority: 'urgent', dependsOn: ['base'] },
    { id: 'blocked', status: 'ready', priority: 'high', dependsOn: ['missing'] },
  ];
  assert.deepEqual(readyTasks(tasks, []).map(value => value.id), ['urgent']);
  const adapter = createQuireAdapter({ mode: 'simulation', tasks });
  assert.equal(adapter.mode, 'simulation');
  assert.deepEqual((await adapter.listReadyTasks()).map(value => value.id), ['urgent']);
  await adapter.updateTaskStatus('urgent', 'in-progress');
  assert.equal((await adapter.getTask('urgent')).status, 'in-progress');
  assert.equal(adapter.events[0].simulated, true);
  const disabled = createQuireAdapter();
  await assert.rejects(disabled.listTasks(), /QUIRE_ADAPTER_NOT_CONFIGURED/);
});

test('local HTTP server serves the UI, enforces origin and token checks, and supports a read-only preview', async t => {
  const directory = tempDirectory(t);
  const loc = fakeLocations(directory);
  const filename = path.join(directory, 'store.json');
  const server = createCenterServer({ port: 0, readOnly: true, observe: false, loc, storePath: filename,
    snapshotReader: () => ({ generatedAt: '2026-01-01T00:00:00.000Z', counts: {} }) });
  const address = await server.listen();
  t.after(() => server.close());
  const bootstrap = await fetch(`${address}api/bootstrap`).then(value => value.json());
  assert.equal(bootstrap.readOnly, true);
  const html = await fetch(address).then(value => value.text());
  assert.match(html, /Codex Status/);
  const overview = await fetch(`${address}api/overview`).then(value => value.json());
  assert.equal(overview.generatedAt, '2026-01-01T00:00:00.000Z');
  const forbiddenOrigin = await fetch(`${address}api/bootstrap`, { headers: { Origin: 'https://example.invalid' } });
  assert.equal(forbiddenOrigin.status, 403);
  const deniedWrite = await fetch(`${address}api/projects`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Codex-Center-Token': bootstrap.token },
    body: JSON.stringify({ id: 'sample', name: 'Sample', path: directory }) });
  assert.equal(deniedWrite.status, 403);
  assert.equal(fs.existsSync(filename), false);
});

test('local HTTP mutations require the per-process token and retain only registered metadata', async t => {
  const directory = tempDirectory(t);
  const repo = path.join(directory, 'repo');
  createGitProject(repo);
  const loc = fakeLocations(path.join(directory, 'home'));
  const filename = path.join(directory, 'store.json');
  const server = createCenterServer({ port: 0, readOnly: false, observe: false, loc, storePath: filename,
    snapshotReader: () => ({ generatedAt: new Date().toISOString() }) });
  const address = await server.listen();
  t.after(() => server.close());
  const bootstrap = await fetch(`${address}api/bootstrap`).then(value => value.json());
  const body = { id: 'sample', name: 'Sample', path: repo, developmentBranch: 'main' };
  const denied = await fetch(`${address}api/projects`, { method: 'POST', headers: {
    'Content-Type': 'application/json', Origin: new URL(address).origin,
  }, body: JSON.stringify(body) });
  assert.equal(denied.status, 403);
  const accepted = await fetch(`${address}api/projects`, { method: 'POST', headers: {
    'Content-Type': 'application/json', Origin: new URL(address).origin,
    'X-Codex-Center-Token': bootstrap.token,
  }, body: JSON.stringify(body) });
  assert.equal(accepted.status, 201);
  assert.equal(readStore(filename).projects[0].id, 'sample');
});
