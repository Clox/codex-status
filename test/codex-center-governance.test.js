'use strict';

require('./test-isolation');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const center = require('../lib/codex-center');
const governance = require('../lib/codex-center-governance');
const { readStore } = require('../lib/codex-center-store');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'center-governance-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }).trim();
  git('init', '-b', 'main');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'base');
  const store = path.join(root, 'store', 'state.json');
  center.addProject({ id: 'project', name: 'Test', path: repo }, store);
  const task = (id, opts = {}) => center.createTask({ id, projectId: 'project', title: id, ...opts }, store);
  const action = body => governance.action(body, store);
  return { repo, git, store, task, action };
}

test('dependency edits are atomic, revision checked and cannot create cycles', t => {
  const f = fixture(t);
  f.task('first');
  f.task('second', { dependsOn: ['first'] });
  const third = f.task('third', { dependsOn: ['second'] });
  assert.throws(() => f.action({ type: 'governance-task-update', id: 'first', revision: 0,
    title: 'lost change', dependsOn: ['third'] }), /TASK_DEPENDENCY_CYCLE/);
  assert.equal(readStore(f.store).tasks[0].title, 'first');
  const updated = f.action({ type: 'governance-task-update', id: 'third', revision: third.revision, priority: 'urgent' });
  assert.equal(updated.revision, 1);
  assert.throws(() => f.action({ type: 'governance-task-update', id: 'third', revision: 0, priority: 'low' }), /TASK_REVISION_CONFLICT/);
  const view = governance.governanceView(readStore(f.store), { threads: [], worktrees: [] }).project;
  assert.deepEqual(view.readyQueue, ['first']);
  assert.deepEqual(view.tasks.find(task => task.id === 'third').blockers.map(x => x.id), ['second']);
});

test('reservations cannot bypass dependencies or blocked and review states', t => {
  const f = fixture(t);
  f.task('first');
  f.task('second', { dependsOn: ['first'] });
  const worktree = center.registerWorktree({ projectId: 'project', path: f.repo }, f.store);
  assert.throws(() => center.reserveWorktree({ worktreeId: worktree.id, taskId: 'second' }, f.store), /TASK_DEPENDENCIES_NOT_DONE/);
  center.setTaskStatus('first', 'review', {}, f.store);
  center.setTaskStatus('first', 'done', { confirmation: 'DONE first' }, f.store);
  center.setTaskStatus('second', 'blocked', {}, f.store);
  assert.throws(() => center.reserveWorktree({ worktreeId: worktree.id, taskId: 'second' }, f.store), /TASK_NOT_RESUMABLE/);
  center.setTaskStatus('second', 'ready', {}, f.store);
  const reservation = center.reserveWorktree({ worktreeId: worktree.id, taskId: 'second' }, f.store);
  assert.equal(reservation.status, 'active');
  assert.throws(() => f.action({ type: 'governance-task-update', id: 'second', revision: 3, dependsOn: [] }), /TASK_DEPENDENCIES_LOCKED|TASK_REVISION_CONFLICT/);
});

test('manual evidence and handovers are project scoped and never executed', t => {
  const f = fixture(t);
  f.task('first');
  const revision = f.git('rev-parse', 'HEAD');
  const testRecord = f.action({ type: 'governance-test', projectId: 'project', taskId: 'first',
    revision, commandLabel: 'touch SHOULD_NOT_EXIST', result: 'passed' });
  assert.equal(testRecord.source, 'manual-unverified');
  assert.equal(fs.existsSync(path.join(f.repo, 'SHOULD_NOT_EXIST')), false);
  assert.throws(() => f.action({ type: 'governance-handoff', projectId: 'project', taskId: 'first',
    threadId: 'unknown', summary: 'Progress', nextSteps: 'Review' }), /TASK_THREAD_NOT_LINKED/);
  center.linkTaskThread('first', 'thread-1', f.store);
  const handoff = f.action({ type: 'governance-handoff', projectId: 'project', taskId: 'first',
    threadId: 'thread-1', summary: 'Progress', nextSteps: 'Review' });
  assert.equal(readStore(f.store).handoffs[0].id, handoff.id);
  assert.equal(handoff.status, 'pending');
  assert.throws(() => f.action({ type: 'governance-handoff-accept', id: handoff.id,
    recipientThreadId: 'thread-1' }), /HANDOFF_RECIPIENT_NOT_LINKED/);
  center.linkTaskThread('first', 'thread-2', f.store);
  const accepted = f.action({ type: 'governance-handoff-accept', id: handoff.id, recipientThreadId: 'thread-2' });
  assert.equal(accepted.status, 'accepted');
  assert.throws(() => f.action({ type: 'governance-handoff-accept', id: handoff.id,
    recipientThreadId: 'thread-2' }), /HANDOFF_NOT_PENDING/);
  assert.throws(() => f.action({ type: 'governance-test', projectId: 'project', taskId: 'missing',
    revision, commandLabel: 'test', result: 'passed' }), /TASK_NOT_FOUND/);
});

test('Git ancestry is observed and release manifests require matching review and test evidence', t => {
  const f = fixture(t);
  f.task('first');
  f.git('switch', '-c', 'feature');
  f.git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'feature');
  const revision = f.git('rev-parse', 'HEAD');
  const request = { projectId: 'project', revision, taskIds: ['first'], targetBranch: 'main' };
  const initial = f.action({ ...request, type: 'governance-release-check' });
  assert.equal(initial.blockers.length, 3);
  assert.throws(() => f.action({ ...request, type: 'governance-release-prepare' }), /RELEASE_PRECHECK_BLOCKED/);
  const observed = f.action({ ...request, type: 'governance-verify-integration' });
  assert.equal(observed.state, 'not-integrated');
  assert.equal(observed.source, 'git-ancestry');
  f.git('switch', 'main');
  f.git('merge', '--ff-only', 'feature');
  assert.equal(f.action({ ...request, type: 'governance-verify-integration' }).state, 'integrated');
  center.setTaskStatus('first', 'review', {}, f.store);
  center.setTaskStatus('first', 'done', { confirmation: 'DONE first' }, f.store);
  f.action({ type: 'governance-test', projectId: 'project', taskId: 'first', revision, commandLabel: 'test', result: 'passed' });
  const check = f.action({ ...request, type: 'governance-release-check' });
  assert.deepEqual(check.blockers, []);
  assert.equal(check.warnings.length, 2);
  const plan = f.action({ ...request, type: 'governance-release-prepare' });
  assert.equal(plan.status, 'manifest-prepared');
  assert.equal(readStore(f.store).releasePlans.length, 1);
  f.action({ type: 'governance-test', projectId: 'project', taskId: 'first', revision, commandLabel: 'test', result: 'failed' });
  assert.throws(() => f.action({ ...request, type: 'governance-release-prepare' }), /RELEASE_PRECHECK_BLOCKED/);
  assert.throws(() => f.action({ ...request, revision: '--help', type: 'governance-verify-integration' }), /INVALID_REVISION/);
  assert.throws(() => f.action({ ...request, targetBranch: '../main', type: 'governance-verify-integration' }), /INVALID_TARGET_BRANCH/);
});

test('review withdrawal and stale status updates preserve the audit trail', t => {
  const f = fixture(t);
  const task = f.task('first', { description: 'First line\nSecond line' });
  assert.equal(task.description, 'First line\nSecond line');
  const reviewing = f.action({ type: 'governance-task-status', id: 'first', status: 'review', revision: 0 });
  assert.throws(() => f.action({ type: 'governance-task-status', id: 'first', status: 'done',
    confirmation: 'DONE first', revision: 0 }), /TASK_REVISION_CONFLICT/);
  f.action({ type: 'governance-task-status', id: 'first', status: 'ready', revision: reviewing.revision, reason: 'Changes needed' });
  const state = readStore(f.store);
  assert.equal(state.reviews[0].status, 'withdrawn');
  assert.equal(state.reviews[0].decisionNote, 'Changes needed');
  assert.throws(() => f.action({ type: 'governance-task-status', id: 'first', status: 'done',
    confirmation: 'DONE first' }), /TASK_COMPLETION_CONFIRMATION_REQUIRED/);
});
