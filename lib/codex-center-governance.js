'use strict';

const crypto = require('node:crypto');
const { transact } = require('./codex-center-store');
const center = require('./codex-center');
const { readyTasks } = require('./codex-center-queue');
const { runGit } = require('./codex-center-git');
const fs = require('node:fs');

function text(value, field, max = 500) {
  if (typeof value !== 'string' || !value.trim() || value.length > max ||
      (['task_description', 'handoff_summary', 'handoff_next_steps', 'test_summary'].includes(field)
        ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/).test(value)) {
    throw new Error('INVALID_' + field.toUpperCase());
  }
  return value.trim();
}
function id(value, field = 'id') {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value)) {
    throw new Error('INVALID_' + field.toUpperCase());
  }
  return value;
}
function find(records, key, kind) {
  const item = records.find(record => record.id === id(key, kind + '_id'));
  if (!item) throw new Error(kind.toUpperCase() + '_NOT_FOUND');
  return item;
}
function commit(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{7,64}$/i.test(value)) throw new Error('INVALID_REVISION');
  return value.toLowerCase();
}
function dependencies(store, task, values) {
  if (!Array.isArray(values) || values.length > 100) throw new Error('INVALID_DEPENDENCIES');
  const ids = [...new Set(values.map(value => id(value, 'dependency')))];
  const byId = new Map(store.tasks.map(item => [item.id, item]));
  const visited = new Set();
  const visit = current => {
    if (current === task.id) throw new Error('TASK_DEPENDENCY_CYCLE');
    if (visited.has(current)) return;
    visited.add(current);
    const item = byId.get(current);
    if (!item || item.projectId !== task.projectId) throw new Error('TASK_DEPENDENCY_PROJECT_MISMATCH');
    for (const child of item.dependsOn || []) visit(child);
  };
  ids.forEach(visit);
  return ids;
}

// Edits are checked inside the same store transaction as the write. A stale
// browser cannot silently replace a concurrent edit or a changed task state.
function updateTask(input, filename) {
  return transact(filename, store => {
    const task = find(store.tasks, input.id, 'task');
    if (!Number.isSafeInteger(input.revision) || input.revision !== (task.revision || 0)) {
      throw new Error('TASK_REVISION_CONFLICT');
    }
    if (['done', 'cancelled'].includes(task.status)) throw new Error('TASK_TERMINAL_STATUS');
    if ('title' in input) task.title = text(input.title, 'task_title', 160);
    if ('description' in input) {
      if (input.description !== '') text(input.description, 'task_description', 4000);
      task.description = input.description.trim();
    }
    if ('priority' in input) {
      if (!['low', 'normal', 'high', 'urgent'].includes(input.priority)) throw new Error('INVALID_TASK_PRIORITY');
      task.priority = input.priority;
    }
    if ('dependsOn' in input) {
      if (['in-progress', 'review'].includes(task.status)) throw new Error('TASK_DEPENDENCIES_LOCKED');
      task.dependsOn = dependencies(store, task, input.dependsOn);
    }
    task.revision = (task.revision || 0) + 1;
    task.updatedAt = new Date().toISOString();
    return task;
  }).result;
}

function recordTest(input, filename) {
  const projectId = id(input.projectId, 'project_id');
  const taskId = input.taskId ? id(input.taskId, 'task_id') : null;
  const revision = commit(input.revision);
  const commandLabel = text(input.commandLabel, 'command_label', 300);
  if (!['passed', 'failed', 'unknown'].includes(input.result)) throw new Error('INVALID_TEST_RESULT');
  const summary = input.summary ? text(input.summary, 'test_summary', 500) : null;
  return transact(filename, store => {
    find(store.projects, projectId, 'project');
    if (taskId && find(store.tasks, taskId, 'task').projectId !== projectId) throw new Error('TASK_PROJECT_MISMATCH');
    const record = { id: 'test-' + crypto.randomUUID(), projectId, taskId, revision, commandLabel,
      result: input.result, summary, source: 'manual-unverified', createdAt: new Date().toISOString() };
    store.tests.push(record);
    return record;
  }).result;
}

function recordHandoff(input, filename) {
  const projectId = id(input.projectId, 'project_id');
  const taskId = id(input.taskId, 'task_id');
  const summary = text(input.summary, 'handoff_summary', 500);
  const nextSteps = text(input.nextSteps, 'handoff_next_steps', 500);
  const threadId = input.threadId || null;
  return transact(filename, store => {
    find(store.projects, projectId, 'project');
    const task = find(store.tasks, taskId, 'task');
    if (task.projectId !== projectId) throw new Error('TASK_PROJECT_MISMATCH');
    if (threadId && !(task.codexThreadIds || []).includes(threadId)) throw new Error('TASK_THREAD_NOT_LINKED');
    const record = { id: 'handoff-' + crypto.randomUUID(), projectId, taskId, threadId, summary, nextSteps,
      source: 'manual', status: 'pending', acceptedAt: null, recipientThreadId: null, createdAt: new Date().toISOString() };
    store.handoffs.push(record);
    return record;
  }).result;
}

function acceptHandoff(input, filename) {
  const recipientThreadId = text(input.recipientThreadId, 'recipient_thread_id', 200);
  return transact(filename, store => {
    const handoff = find(store.handoffs, input.id, 'handoff');
    const task = find(store.tasks, handoff.taskId, 'task');
    if (handoff.status !== 'pending') throw new Error('HANDOFF_NOT_PENDING');
    if (handoff.threadId === recipientThreadId ||
        !(task.codexThreadIds || []).includes(recipientThreadId)) throw new Error('HANDOFF_RECIPIENT_NOT_LINKED');
    handoff.status = 'accepted';
    handoff.recipientThreadId = recipientThreadId;
    handoff.acceptedAt = new Date().toISOString();
    return handoff;
  }).result;
}

function checkedProject(store, projectId) {
  const project = find(store.projects, projectId, 'project');
  const common = runGit(project.path, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  try {
    if (!common.ok || fs.realpathSync(common.stdout.trim()) !== fs.realpathSync(project.gitCommonDir)) {
      throw new Error('PROJECT_GIT_MISMATCH');
    }
  } catch { throw new Error('PROJECT_GIT_MISMATCH'); }
  return project;
}
function resolveCommit(project, revision) {
  const value = commit(revision);
  const resolved = runGit(project.path, ['rev-parse', '--verify', '--end-of-options', value + '^{commit}']);
  const sha = resolved.stdout.trim();
  if (!resolved.ok || !/^[a-f0-9]{40,64}$/.test(sha)) throw new Error('COMMIT_NOT_FOUND');
  return sha;
}
function ancestry(project, revision, branch) {
  const targetBranch = text(branch, 'target_branch', 160);
  if (!/^[a-zA-Z0-9._/-]+$/.test(targetBranch) || targetBranch.startsWith('-') ||
      targetBranch.includes('..') || targetBranch.startsWith('refs/')) throw new Error('INVALID_TARGET_BRANCH');
  const target = runGit(project.path, ['rev-parse', '--verify', '--end-of-options',
    'refs/heads/' + targetBranch + '^{commit}']);
  const targetSha = target.stdout.trim();
  if (!target.ok || !/^[a-f0-9]{40,64}$/.test(targetSha)) throw new Error('TARGET_BRANCH_NOT_FOUND');
  const result = runGit(project.path, ['--no-replace-objects', 'merge-base', '--is-ancestor', revision, targetSha]);
  if (!result.ok && result.status !== 1) throw new Error('GIT_ANCESTRY_UNKNOWN');
  if (result.status === 1) {
    const shallow = runGit(project.path, ['rev-parse', '--is-shallow-repository']);
    if (!shallow.ok || shallow.stdout.trim() !== 'false') throw new Error('GIT_ANCESTRY_UNKNOWN');
  }
  return { targetBranch, targetSha, state: result.ok ? 'integrated' : 'not-integrated' };
}
function verifyIntegration(input, filename) {
  return transact(filename, store => {
    const project = checkedProject(store, input.projectId);
    const revision = resolveCommit(project, input.revision);
    const check = ancestry(project, revision, input.targetBranch);
    const stamp = new Date().toISOString();
    const record = { id: 'integration-' + crypto.randomUUID(), projectId: project.id, worktreeId: null,
      revision, ...check, source: 'git-ancestry', observedAt: stamp, createdAt: stamp, note: null };
    store.integrations.push(record);
    return record;
  }).result;
}

// A manifest pins observed Git state and the evidence reviewed at preparation
// time. It does not build, deploy or change any branch.
function releaseCheck(store, input) {
  const project = checkedProject(store, input.projectId);
  const revision = resolveCommit(project, input.revision);
  if (!Array.isArray(input.taskIds) || !input.taskIds.length || input.taskIds.length > 100) {
    throw new Error('INVALID_RELEASE_TASKS');
  }
  const taskIds = [...new Set(input.taskIds.map(value => id(value, 'task_id')))];
  const tasks = taskIds.map(key => find(store.tasks, key, 'task'));
  if (tasks.some(task => task.projectId !== project.id)) throw new Error('TASK_PROJECT_MISMATCH');
  const blockers = [];
  const warnings = ['Uppgiftsgranskningarna är inte bundna till en Git-revision.'];
  for (const task of tasks) if (task.status !== 'done' ||
      !store.reviews.some(review => review.taskId === task.id && review.status === 'accepted')) {
    blockers.push('Uppgiften saknar godkänd granskning: ' + task.id);
  }
  const tests = store.tests.filter(test => test.projectId === project.id && test.revision === revision);
  for (const task of tasks) {
    const latest = tests.filter(test => test.taskId === task.id).at(-1);
    if (!latest || latest.result !== 'passed') blockers.push('Godkänt test för revisionen saknas: ' + task.id);
  }
  if (tests.length) warnings.push('Testresultaten är manuellt registrerade och ej oberoende verifierade.');
  let integration = null;
  if (input.targetBranch) {
    integration = ancestry(project, revision, input.targetBranch);
    if (integration.state !== 'integrated') blockers.push('Revisionen finns inte i målgrenen.');
  } else warnings.push('Integration mot målgren har inte kontrollerats.');
  return { projectId: project.id, revision, taskIds, integration, blockers, warnings,
    testIds: tests.map(test => test.id), checkedAt: new Date().toISOString() };
}
function prepareRelease(input, filename) {
  return transact(filename, store => {
    const check = releaseCheck(store, input);
    if (check.blockers.length) throw new Error('RELEASE_PRECHECK_BLOCKED');
    const record = { id: 'plan-' + crypto.randomUUID(), ...check, status: 'manifest-prepared',
      source: 'local-git-and-manual-evidence', createdAt: new Date().toISOString() };
    store.releasePlans.push(record);
    return record;
  }).result;
}

function governanceView(store, view) {
  const byId = new Map(store.tasks.map(task => [task.id, task]));
  const ready = readyTasks(store.tasks, store.reservations);
  const readyIds = new Set(ready.map(task => task.id));
  const result = {};
  for (const project of store.projects) {
    const tasks = store.tasks.filter(task => task.projectId === project.id).map(task => ({
      ...task, revision: task.revision || 0,
      blockers: (task.dependsOn || []).filter(key => byId.get(key)?.status !== 'done').map(key => ({
        id: key, title: byId.get(key)?.title || key, status: byId.get(key)?.status || 'unknown',
      })),
      ready: readyIds.has(task.id),
      reservationId: store.reservations.find(r => r.taskId === task.id && ['active', 'needs-review'].includes(r.status))?.id || null,
    }));
    const ids = new Set(tasks.map(task => task.id));
    const scoped = records => records.filter(record => record.projectId === project.id);
    result[project.id] = { projectId: project.id, tasks,
      readyQueue: ready.filter(task => task.projectId === project.id).map(task => task.id),
      reviews: store.reviews.filter(review => ids.has(review.taskId)),
      integrations: scoped(store.integrations), deployments: scoped(store.deployments),
      tests: scoped(store.tests), handoffs: scoped(store.handoffs), releasePlans: scoped(store.releasePlans), reservations: store.reservations.filter(r =>
        (r.taskId && ids.has(r.taskId)) || store.worktrees.some(w => w.id === r.worktreeId && w.projectId === project.id)),
      worktrees: (view.worktrees || []).filter(w => w.projectId === project.id),
      threads: (view.threads || []).filter(t => t.project?.id === project.id),
      counts: { ready: tasks.filter(t => t.ready).length, blocked: tasks.filter(t => t.blockers.length || t.status === 'blocked').length,
        inProgress: tasks.filter(t => t.status === 'in-progress').length, review: tasks.filter(t => t.status === 'review').length,
        done: tasks.filter(t => t.status === 'done').length } };
  }
  return result;
}

function action(input, filename) {
  switch (input.type) {
    case 'governance-task-create':
      return center.createTask({ id: input.id, projectId: input.projectId, title: input.title,
        description: input.description || '', priority: input.priority || 'normal', dependsOn: input.dependsOn || [], origin: 'manual' }, filename);
    case 'governance-task-update': return updateTask(input, filename);
    case 'governance-task-status':
      return center.setTaskStatus(input.id, input.status, { confirmation: input.confirmation, reason: input.reason, revision: input.revision ?? null }, filename);
    case 'governance-test': return recordTest(input, filename);
    case 'governance-verify-integration': return verifyIntegration(input, filename);
    case 'governance-release-check': return releaseCheck(require('./codex-center-store').readStore(filename), input);
    case 'governance-release-prepare': return prepareRelease(input, filename);
    case 'governance-handoff': return recordHandoff(input, filename);
    case 'governance-handoff-accept': return acceptHandoff(input, filename);
    case 'governance-integration':
      return center.recordIntegration({ projectId: input.projectId, worktreeId: input.worktreeId || null,
        targetBranch: input.targetBranch, revision: commit(input.revision), state: input.state,
        source: 'manual-unverified', note: input.note || null }, filename);
    case 'governance-deployment':
      if (!['deployed', 'failed', 'unknown', 'prepared'].includes(input.state)) throw new Error('INVALID_DEPLOYMENT_STATE');
      return center.recordDeployment({ projectId: input.projectId, environment: input.environment,
        revision: input.revision ? commit(input.revision) : null, state: input.state,
        source: 'manual-unverified', note: input.note || null }, filename);
    default: throw new Error('INVALID_GOVERNANCE_ACTION');
  }
}

module.exports = { updateTask, recordTest, recordHandoff, acceptHandoff, governanceView, releaseCheck, prepareRelease, verifyIntegration, action };
