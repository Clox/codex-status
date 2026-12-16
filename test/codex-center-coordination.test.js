'use strict';
require('./test-isolation');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const center = require('../lib/codex-center');
const { readStore } = require('../lib/codex-center-store');
const { guardReservation } = require('../lib/codex-center-operations');
const { coordinationView, registerObservations, resultEvents, verifyObservedOwner } = require('../lib/codex-center-coordination');
const { recordHook, readHook, activityCategory } = require('../lib/codex-center-hooks');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'center-pilot-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo'), first = path.join(root, 'first'), second = path.join(root, 'second');
  fs.mkdirSync(repo);
  function git(args) {
    const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
  git(['init', '-b', 'main']);
  git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'seed']);
  git(['worktree', 'add', '-b', 'feature-one', first]);
  git(['worktree', 'add', '-b', 'feature-two', second]);
  const store = path.join(root, 'state', 'store.json');
  center.addProject({ id: 'project', name: 'Project', path: repo, developmentBranch: 'main' }, store);
  const a = center.registerWorktree({ projectId: 'project', path: first }, store);
  const b = center.registerWorktree({ projectId: 'project', path: second }, store);
  const main = center.registerWorktree({ projectId: 'project', path: repo }, store);
  return { root, repo, first, second, store, a, b, main };
}
function coordinate(f, task, wt, thread) {
  return center.coordinateWork({ intent: 'write', projectId: 'project', taskId: task, title: task,
    worktreeId: wt.id, threadId: thread, instanceId: 'default' }, f.store,
    { guard: id => guardReservation(f.store, id) });
}

test('isolated pilot resumes the same reservation and preserves it across failures and restart', t => {
  const f = fixture(t);
  const a = coordinate(f, 'task-a', f.a, 'thread-a');
  const again = coordinate(f, 'task-a', f.a, 'thread-a');
  assert.equal(again.reservation.id, a.reservation.id);
  const b = coordinate(f, 'task-b', f.b, 'thread-b');
  assert.notEqual(a.reservation.id, b.reservation.id);
  assert.throws(() => coordinate(f, 'task-c', f.a, 'thread-c'), /WORKTREE_RESERVED/);
  assert.equal(readStore(f.store).tasks.some(x => x.id === 'task-c'), false);
  center.flagReservationForReview(a.reservation.id, 'quota interruption', f.store);
  const restarted = readStore(f.store);
  assert.equal(restarted.reservations.find(r => r.id === a.reservation.id).status, 'needs-review');
  assert.throws(() => coordinate(f, 'task-c', f.a, 'thread-c'), /WORKTREE_RESERVED/);
  assert.throws(() => coordinate(f, 'task-main', f.main, 'thread-main'), /WORKTREE_PROTECTED/);
  const read = center.coordinateWork({ intent: 'read', projectId: 'project',
    threadId: 'thread-read', instanceId: 'default' }, f.store);
  assert.equal(read.reservation, null);
  assert.equal(readStore(f.store).tasks.length, 2);
});

test('two processes cannot reserve the same checkout', async t => {
  const f = fixture(t);
  const modulePath = require.resolve('../lib/codex-center');
  const guardPath = require.resolve('../lib/codex-center-operations');
  const script = `const c=require(process.argv[1]),g=require(process.argv[2]);try {
    const r=c.coordinateWork({intent:'write',projectId:'project',taskId:process.argv[4],title:'Pilot',
      worktreeId:process.argv[5],threadId:process.argv[4],instanceId:'default'},process.argv[3],
      {guard:id=>g.guardReservation(process.argv[3],id)});process.stdout.write(r.reservation.id);
    } catch(e){process.stderr.write(e.message);process.exitCode=2;}`;
  function run(task) {
    return new Promise(resolve => {
      const p = spawn(process.execPath, ['-e', script, modulePath, guardPath, f.store, task, f.a.id]);
      let error = '';
      p.stderr.on('data', x => error += x);
      p.on('close', code => resolve({ code, error }));
    });
  }
  const results = await Promise.all([run('task-one'), run('task-two')]);
  assert.deepEqual(results.map(r => r.code).sort(), [0, 2]);
  assert.match(results.find(r => r.code === 2).error, /WORKTREE_RESERVED/);
  assert.equal(readStore(f.store).reservations.length, 1);
  assert.equal(readStore(f.store).tasks.length, 1);
});

test('observed cwd wins over Desktop project and mismatches remain visible', t => {
  const f = fixture(t);
  coordinate(f, 'task-a', f.a, 'thread-a');
  const store = readStore(f.store);
  const threads = [{ id: 'thread-a', instanceId: 'default', cwd: f.second, project: { id: 'desktop-project' } }];
  const view = coordinationView(threads, store)[0];
  assert.equal(view.projectId, 'project');
  assert.equal(view.worktreeId, f.b.id);
  assert.equal(view.intent, 'unknown');
  assert.equal(verifyObservedOwner({ threadId: 'thread-a', instanceId: 'default', projectId: 'project' }, threads, store).taskId, 'task-a');
  assert.throws(() => verifyObservedOwner({ threadId: 'thread-a', instanceId: 'other', projectId: 'project' }, threads, store),
    /THREAD_INSTANCE_NOT_OBSERVED/);
  const other = { ...f.b, id: 'other', projectId: 'other-project' };
  assert.equal(coordinationView(threads, { ...store, worktrees: [...store.worktrees.filter(w => w.id !== f.b.id), other] })[0].state,
    'project-mismatch');
  const observed = registerObservations(threads, store, {}, 1000);
  assert.equal(observed.changed, true);
  assert.equal(registerObservations(threads, store, observed.observations, 1001).changed, false);
});

test('results are locally acknowledged independently from task and Desktop read status', () => {
  const thread = { id: 'thread', instanceId: 'default', activity: { state: 'completed', observedAtMs: 900 } };
  let state = resultEvents([thread], null, 1000);
  assert.equal(state.results.length, 0);
  thread.activity.observedAtMs = 1100;
  state = resultEvents([thread], state, 1200);
  assert.equal(state.results.length, 1);
  state.results[0].acknowledged = true;
  state = resultEvents([thread], state, 1300);
  assert.equal(state.results.length, 1);
  assert.equal(state.results[0].acknowledged, true);
});

test('hook recorder stores only a bounded category and expires signals', t => {
  const f = fixture(t);
  const payload = { hook_event_name: 'PreToolUse', session_id: 'thread-a', tool_name: 'Bash',
    tool_input: { command: 'git status --secret' }, prompt: 'private', transcript_path: '/private' };
  assert.equal(activityCategory(payload), 'git');
  const signal = recordHook(f.store, 'default', payload, 1000);
  assert.deepEqual(Object.keys(signal).sort(), ['at', 'category', 'event', 'instanceId', 'threadId']);
  assert.doesNotMatch(JSON.stringify(signal), /secret|private|git status/);
  assert.equal(readHook(f.store, 'default', 'thread-a', 1100).category, 'git');
  assert.equal(readHook(f.store, 'default', 'thread-a', 122000), null);
  assert.equal(readHook(f.store, 'other', 'thread-a', 1100), null);
  assert.throws(() => recordHook(f.store, 'default', { ...payload, session_id: '../escape' }), /INVALID_HOOK_ID/);
});

test('a crashed lock holder does not release a durable reservation', async t => {
  const f = fixture(t);
  const a = coordinate(f, 'task-a', f.a, 'thread-a');
  const lockModule = require.resolve('../lib/codex-operation-lock');
  const child = spawn(process.execPath, ['-e',
    "require(process.argv[1]).acquireOperationLock(process.argv[2]); process.stdout.write('ready'); setInterval(()=>{},1000)",
    lockModule, f.store + '.lock']);
  await new Promise((resolve, reject) => {
    child.stdout.once('data', resolve);
    child.once('error', reject);
    child.once('exit', code => { if (code) reject(new Error('lock holder exited')); });
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.kill('SIGKILL');
  await exited;
  assert.throws(() => coordinate(f, 'task-b', f.a, 'thread-b'), /WORKTREE_RESERVED/);
  assert.equal(readStore(f.store).reservations.find(r => r.id === a.reservation.id).status, 'active');
  assert.equal(coordinate(f, 'task-b', f.b, 'thread-b').reservation.status, 'active');
});
