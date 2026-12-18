'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { defaultStorePath, readStore, transact } = require('./codex-center-store');

const TASK_STATES = Object.freeze(['queued', 'ready', 'in-progress', 'blocked', 'review', 'done', 'cancelled']);
const ACTIVE_RESERVATION_STATES = new Set(['active', 'needs-review']);
const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const THREAD_ID = /^[A-Za-z0-9._:-]{1,200}$/;

function nowIso() { return new Date().toISOString(); }
function requireId(value, kind) {
  if (typeof value !== 'string' || !ID.test(value)) throw new Error(`INVALID_${kind.toUpperCase()}_ID`);
  return value;
}
function requireText(value, kind, maximum = 160) {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error(`INVALID_${kind.toUpperCase()}`);
  }
  return value.trim();
}
function requireDescription(value) {
  if (typeof value !== 'string' || value.length > 4000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) {
    throw new Error('INVALID_TASK_DESCRIPTION');
  }
  return value.trim();
}
function getById(collection, id, kind) {
  const found = collection.find(value => value.id === id);
  if (!found) throw new Error(`${kind.toUpperCase()}_NOT_FOUND`);
  return found;
}
function activeReservation(store, worktreeId) {
  return store.reservations.find(value => value.worktreeId === worktreeId &&
    ACTIVE_RESERVATION_STATES.has(value.status)) || null;
}
function sameReservationOwner(left, right) {
  return left?.threadId === right?.threadId && left?.instanceId === right?.instanceId;
}
function pathForGit(value) {
  const resolved = fs.realpathSync(value);
  if (!fs.statSync(resolved).isDirectory()) throw new Error('PROJECT_PATH_NOT_DIRECTORY');
  return resolved;
}
function git(directory, args, options = {}) {
  try {
    return execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-C', directory, ...args], { encoding: 'utf8', timeout: 5000,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...options }).trimEnd();
  } catch (error) {
    const detail = String(error.stderr || '').trim();
    const result = new Error(detail && /not a git repository/i.test(detail)
      ? 'GIT_REPOSITORY_NOT_FOUND' : 'GIT_READ_FAILED');
    result.exitCode = error.status;
    throw result;
  }
}
function inspectGitDirectory(directory) {
  const root = pathForGit(git(directory, ['rev-parse', '--show-toplevel']));
  const commonValue = git(directory, ['rev-parse', '--git-common-dir']);
  const commonDir = path.resolve(directory, commonValue);
  const head = git(directory, ['rev-parse', '--verify', 'HEAD']);
  let branch = '';
  try { branch = git(directory, ['symbolic-ref', '--quiet', '--short', 'HEAD']); } catch {}
  return { root, commonDir, head, branch: branch || null };
}

function addProject({ id, name, path: projectPath, developmentBranch = null, productionBranch = null,
  protectedBranches = [] }, filename = defaultStorePath()) {
  const projectId = requireId(id, 'project');
  const displayName = requireText(name, 'project_name');
  const root = pathForGit(projectPath);
  const gitInfo = inspectGitDirectory(root);
  if (gitInfo.root !== root) throw new Error('PROJECT_PATH_MUST_BE_REPOSITORY_ROOT');
  const timestamp = nowIso();
  return transact(filename, store => {
    if (store.projects.some(value => value.id === projectId)) throw new Error('PROJECT_ALREADY_REGISTERED');
    if (store.projects.some(value => value.gitCommonDir === gitInfo.commonDir)) throw new Error('PROJECT_ALREADY_REGISTERED');
    const branches = [...new Set((protectedBranches || []).map(value => requireText(value, 'branch', 160)))];
    if (developmentBranch) branches.push(requireText(developmentBranch, 'development_branch', 160));
    if (productionBranch) branches.push(requireText(productionBranch, 'production_branch', 160));
    const record = { id: projectId, name: displayName, path: root, gitCommonDir: gitInfo.commonDir,
      developmentBranch: developmentBranch ? requireText(developmentBranch, 'development_branch', 160) : null,
      productionBranch: productionBranch ? requireText(productionBranch, 'production_branch', 160) : null,
      protectedBranches: [...new Set(branches)], deploymentCheck: null, testCommand: null,
      quireAdapter: 'disabled', createdAt: timestamp, updatedAt: timestamp };
    store.projects.push(record);
    return record;
  }).result;
}

function worktreeIdFor(directory) {
  return `wt-${crypto.createHash('sha256').update(directory).digest('hex').slice(0, 20)}`;
}

function registerWorktree({ projectId, path: worktreePath, baseBranch = null, taskId = null,
  codexThreadIds = [] }, filename = defaultStorePath()) {
  const id = requireId(projectId, 'project');
  const directory = pathForGit(worktreePath);
  const gitInfo = inspectGitDirectory(directory);
  const timestamp = nowIso();
  return transact(filename, store => {
    const project = getById(store.projects, id, 'project');
    if (gitInfo.commonDir !== project.gitCommonDir) throw new Error('WORKTREE_PROJECT_MISMATCH');
    if (gitInfo.root !== directory) throw new Error('WORKTREE_PATH_MUST_BE_CHECKOUT_ROOT');
    const worktreeId = worktreeIdFor(directory);
    const existing = store.worktrees.find(value => value.id === worktreeId);
    if (existing) {
      if (existing.projectId !== id) throw new Error('WORKTREE_PROJECT_MISMATCH');
      existing.baseBranch = baseBranch ? requireText(baseBranch, 'base_branch', 160) : existing.baseBranch;
      existing.updatedAt = timestamp;
      if (taskId) attachTask(store, taskId, existing.id);
      for (const threadId of codexThreadIds) linkThread(store, taskId, threadId);
      return existing;
    }
    const record = { id: worktreeId, projectId: id, path: directory, branch: gitInfo.branch,
      baseBranch: baseBranch ? requireText(baseBranch, 'base_branch', 160) : null,
      codexThreadIds: [...new Set(codexThreadIds.map(validateThreadId))],
      source: 'git-worktree-list', createdAt: timestamp, updatedAt: timestamp };
    store.worktrees.push(record);
    if (taskId) attachTask(store, taskId, record.id);
    return record;
  }).result;
}

function validateThreadId(threadId) {
  if (typeof threadId !== 'string' || !THREAD_ID.test(threadId)) throw new Error('INVALID_THREAD_ID');
  return threadId;
}

function createTaskInStore(store, { id = 'task-' + crypto.randomUUID(), projectId, title, description = '', quireId = null, priority = 'normal',
  dependsOn = [], origin = 'manual' }) {
  const taskId = requireId(id, 'task');
  const project = requireId(projectId, 'project');
  const label = requireText(title, 'task_title');
  const timestamp = nowIso();
  getById(store.projects, project, 'project');
  if (store.tasks.some(value => value.id === taskId)) throw new Error('TASK_ALREADY_EXISTS');
  if (!Array.isArray(dependsOn) || dependsOn.length > 100) throw new Error('INVALID_DEPENDENCIES');
  const dependencyIds = [...new Set(dependsOn.map(value => requireId(value, 'task_dependency')))];
  for (const dependencyId of dependencyIds) {
    const dependency = getById(store.tasks, dependencyId, 'task');
    if (dependency.projectId !== project) throw new Error('TASK_DEPENDENCY_PROJECT_MISMATCH');
  }
  if (!['low', 'normal', 'high', 'urgent'].includes(priority)) throw new Error('INVALID_TASK_PRIORITY');
  if (!['manual', 'cli', 'quire', 'thread', 'queue'].includes(origin)) throw new Error('INVALID_TASK_ORIGIN');
  const record = { id: taskId, projectId: project, title: label, origin,
    description: requireDescription(description || ''),
    quireId: quireId == null ? null : requireText(quireId, 'quire_id', 120),
    status: 'ready', priority, dependsOn: dependencyIds, worktreeId: null, revision: 0,
    codexThreadIds: [], createdAt: timestamp, updatedAt: timestamp,
    completedAt: null, lastResumedAt: null };
  store.tasks.push(record);
  return record;
}

function createTask(input, filename = defaultStorePath()) {
  return transact(filename, store => createTaskInStore(store, input)).result;
}

function attachTask(store, taskId, worktreeId) {
  const task = getById(store.tasks, requireId(taskId, 'task'), 'task');
  const worktree = getById(store.worktrees, worktreeId, 'worktree');
  if (task.projectId !== worktree.projectId) throw new Error('TASK_WORKTREE_PROJECT_MISMATCH');
  if (task.worktreeId && task.worktreeId !== worktreeId) throw new Error('TASK_ALREADY_HAS_WORKTREE');
  task.worktreeId = worktreeId;
  task.updatedAt = nowIso();
  return task;
}

function linkThread(store, taskId, threadId) {
  if (!taskId) throw new Error('TASK_REQUIRED_FOR_THREAD_LINK');
  const task = getById(store.tasks, requireId(taskId, 'task'), 'task');
  const id = validateThreadId(threadId);
  if (store.tasks.some(item => item.id !== task.id && (item.codexThreadIds || []).includes(id))) {
    throw new Error('THREAD_ALREADY_LINKED');
  }
  if (!task.codexThreadIds.includes(id)) task.codexThreadIds.push(id);
  task.updatedAt = nowIso();
  const worktree = task.worktreeId && store.worktrees.find(value => value.id === task.worktreeId);
  if (worktree && !worktree.codexThreadIds.includes(id)) worktree.codexThreadIds.push(id);
  return task;
}

function assignTaskWorktree(taskId, worktreeId, filename = defaultStorePath()) {
  return transact(filename, store => attachTask(store, taskId, worktreeId)).result;
}

function linkTaskThread(taskId, threadId, filename = defaultStorePath()) {
  return transact(filename, store => linkThread(store, taskId, threadId)).result;
}

function reservationOwner({ threadId = null, instanceId = null } = {}) {
  return {
    threadId: threadId == null || threadId === '' ? null : validateThreadId(threadId),
    instanceId: instanceId == null || instanceId === '' ? null : requireId(instanceId, 'instance'),
  };
}

function createReservation(store, worktreeId, taskId, owner, timestamp) {
  const worktree = getById(store.worktrees, worktreeId, 'worktree');
  const task = taskId ? getById(store.tasks, taskId, 'task') : null;
  if (task && task.projectId !== worktree.projectId) throw new Error('TASK_WORKTREE_PROJECT_MISMATCH');
  if (task && task.status === 'done') throw new Error('TASK_ALREADY_DONE');
  if (task && task.status === 'cancelled') throw new Error('TASK_CANCELLED');
  if (task && !['ready', 'queued', 'in-progress'].includes(task.status)) throw new Error('TASK_NOT_RESUMABLE');
  if (task && (task.dependsOn || []).some(id => store.tasks.find(t => t.id === id)?.status !== 'done')) {
    throw new Error('TASK_DEPENDENCIES_NOT_DONE');
  }
  if (task?.worktreeId && task.worktreeId !== worktreeId) throw new Error('TASK_ALREADY_HAS_WORKTREE');
  const occupied = activeReservation(store, worktree.id);
  if (occupied) {
    if (occupied.taskId === taskId && taskId && owner.threadId &&
        sameReservationOwner(occupied.owner, owner)) return occupied;
    throw new Error(`WORKTREE_RESERVED:${occupied.id}`);
  }
  const taskReservation = taskId && store.reservations.find(value => value.taskId === taskId &&
    ACTIVE_RESERVATION_STATES.has(value.status));
  if (taskReservation && taskReservation.worktreeId !== worktree.id) throw new Error('TASK_ALREADY_RESERVED');
  const reservation = { id: `res-${crypto.randomUUID()}`, worktreeId: worktree.id, taskId: taskId || null,
    owner, status: 'active', createdAt: timestamp, lastConfirmedAt: timestamp,
    releasedAt: null, releasedBy: null, reviewReason: null };
  store.reservations.push(reservation);
  if (task) {
    task.worktreeId = worktree.id; task.status = 'in-progress'; task.updatedAt = timestamp;
    task.revision = (task.revision || 0) + 1;
  }
  return reservation;
}

function reserveWorktree({ worktreeId, taskId = null, owner = {} }, filename = defaultStorePath()) {
  const worktree = requireId(worktreeId, 'worktree');
  const task = taskId == null || taskId === '' ? null : requireId(taskId, 'task');
  const actor = reservationOwner(owner);
  const timestamp = nowIso();
  return transact(filename, store => createReservation(store, worktree, task, actor, timestamp)).result;
}

function resumeTask(taskId, owner = {}, filename = defaultStorePath()) {
  const id = requireId(taskId, 'task');
  const actor = reservationOwner(owner);
  const timestamp = nowIso();
  return transact(filename, store => {
    const task = getById(store.tasks, id, 'task');
    if (!task.worktreeId) throw new Error('TASK_HAS_NO_REGISTERED_WORKTREE');
    if (!['ready', 'queued', 'in-progress'].includes(task.status)) throw new Error('TASK_NOT_RESUMABLE');
    if ((task.dependsOn || []).some(key => store.tasks.find(t => t.id === key)?.status !== 'done')) throw new Error('TASK_DEPENDENCIES_NOT_DONE');
    const active = activeReservation(store, task.worktreeId);
    const reservation = active?.taskId === task.id && actor.threadId &&
      sameReservationOwner(active.owner, actor) ? active
      : active ? (() => { throw new Error(`WORKTREE_RESERVED:${active.id}`); })()
        : createReservation(store, task.worktreeId, task.id, actor, timestamp);
    task.status = 'in-progress';
    task.lastResumedAt = timestamp;
    if (active) task.revision = (task.revision || 0) + 1;
    task.updatedAt = timestamp;
    return { task, reservation, worktree: getById(store.worktrees, task.worktreeId, 'worktree') };
  }).result;
}

// Explicit agent intent is required. Discovery alone never creates a task or reserves a checkout.
function coordinateWork({ intent, projectId, taskId, title, worktreeId, threadId, instanceId }, filename,
  { guard = () => {} } = {}) {
  if (!['read', 'write'].includes(intent)) throw new Error('INVALID_WORK_INTENT');
  const project = requireId(projectId, 'project');
  const owner = reservationOwner({ threadId, instanceId });
  if (!owner.threadId || !owner.instanceId) throw new Error('COORDINATION_OWNER_REQUIRED');
  if (intent === 'read') {
    const store = readStore(filename);
    getById(store.projects, project, 'project');
    return { intent, projectId: project, reservation: null, task: null };
  }
  const taskKey = requireId(taskId, 'task');
  const checkout = requireId(worktreeId, 'worktree');
  return transact(filename, store => {
    getById(store.projects, project, 'project');
    const worktree = getById(store.worktrees, checkout, 'worktree');
    if (worktree.projectId !== project) throw new Error('TASK_WORKTREE_PROJECT_MISMATCH');
    guard(checkout);
    let task = store.tasks.find(item => item.id === taskKey);
    if (!task) task = createTaskInStore(store, { id: taskKey, projectId: project, title, origin: 'thread' });
    if (task.projectId !== project) throw new Error('TASK_WORKTREE_PROJECT_MISMATCH');
    if (task.worktreeId && task.worktreeId !== checkout) throw new Error('TASK_ALREADY_HAS_WORKTREE');
    linkThread(store, taskKey, owner.threadId);
    const reservation = createReservation(store, checkout, taskKey, owner, nowIso());
    return { intent, projectId: project, task, worktree, reservation };
  }).result;
}

function confirmReservation(reservationId, filename = defaultStorePath(), now = nowIso()) {
  return transact(filename, store => {
    const reservation = getById(store.reservations, reservationId, 'reservation');
    if (!ACTIVE_RESERVATION_STATES.has(reservation.status)) throw new Error('RESERVATION_NOT_ACTIVE');
    reservation.lastConfirmedAt = now;
    return reservation;
  }).result;
}

function flagReservationForReview(reservationId, reason, filename = defaultStorePath()) {
  const message = requireText(reason, 'review_reason', 500);
  return transact(filename, store => {
    const reservation = getById(store.reservations, reservationId, 'reservation');
    if (reservation.status === 'released') throw new Error('RESERVATION_NOT_ACTIVE');
    reservation.status = 'needs-review';
    reservation.reviewReason = message;
    reservation.reviewRequestedAt = nowIso();
    return reservation;
  }).result;
}

function releaseReservation(reservationId, confirmation, releasedBy = 'local-user', filename = defaultStorePath()) {
  if (confirmation !== reservationId) throw new Error('RESERVATION_CONFIRMATION_REQUIRED');
  const actor = requireText(releasedBy, 'released_by', 120);
  return transact(filename, store => {
    const reservation = getById(store.reservations, reservationId, 'reservation');
    if (reservation.status === 'released') throw new Error('RESERVATION_ALREADY_RELEASED');
    reservation.status = 'released';
    reservation.releasedAt = nowIso();
    reservation.releasedBy = actor;
    return reservation;
  }).result;
}

function setTaskStatus(taskId, status, { confirmation = null, reason = null, actor = 'local-user', revision = null } = {},
  filename = defaultStorePath()) {
  const id = requireId(taskId, 'task');
  if (!TASK_STATES.includes(status)) throw new Error('INVALID_TASK_STATUS');
  const note = reason == null ? null : requireText(reason, 'task_status_reason', 500);
  const who = requireText(actor, 'task_status_actor', 120);
  return transact(filename, store => {
    const task = getById(store.tasks, id, 'task');
    if (revision !== null && (!Number.isSafeInteger(revision) || revision !== (task.revision || 0))) {
      throw new Error('TASK_REVISION_CONFLICT');
    }
    if (task.status === 'done' || task.status === 'cancelled') throw new Error('TASK_TERMINAL_STATUS');
    if (task.status === status) return task;
    if (status === 'in-progress') throw new Error('TASK_IN_PROGRESS_REQUIRES_RESERVATION');
    const active = store.reservations.find(value => value.taskId === id && ACTIVE_RESERVATION_STATES.has(value.status));
    if (active && ['review', 'done', 'cancelled', 'blocked', 'ready'].includes(status)) {
      throw new Error('TASK_RESERVATION_ACTIVE');
    }
    const timestamp = nowIso();
    if (task.status === 'review' && status !== 'done') {
      for (const review of store.reviews.filter(value => value.taskId === id && value.status === 'pending')) {
        review.status = 'withdrawn'; review.decidedAt = timestamp; review.decidedBy = who;
        review.decisionNote = note;
      }
    }
    if (status === 'done') {
      if (task.status !== 'review' || confirmation !== `DONE ${id}`) throw new Error('TASK_COMPLETION_CONFIRMATION_REQUIRED');
      const review = [...store.reviews].reverse().find(value => value.taskId === id && value.status === 'pending');
      if (!review) throw new Error('TASK_REVIEW_REQUIRED');
      review.status = 'accepted'; review.decidedAt = timestamp; review.decidedBy = who;
      review.decisionNote = note;
      task.completedAt = timestamp;
    } else if (status === 'cancelled') {
      if (confirmation !== `CANCEL ${id}`) throw new Error('TASK_CANCELLATION_CONFIRMATION_REQUIRED');
      task.completedAt = null;
    } else if (status === 'review') {
      store.reviews.push({ id: `review-${crypto.randomUUID()}`, taskId: id, status: 'pending',
        summary: note || 'Manual review requested', createdAt: timestamp, requestedBy: who, decidedAt: null });
    }
    task.status = status;
    task.revision = (task.revision || 0) + 1;
    task.updatedAt = timestamp;
    return task;
  }).result;
}

function recordIntegration({ projectId, worktreeId = null, targetBranch, revision, state, source, note = null },
  filename = defaultStorePath()) {
  const project = requireId(projectId, 'project');
  const target = requireText(targetBranch, 'integration_target', 160);
  const commit = requireText(revision, 'integration_revision', 80);
  if (!['integrated', 'not-integrated', 'unknown'].includes(state)) throw new Error('INVALID_INTEGRATION_STATE');
  const origin = requireText(source, 'integration_source', 160);
  const message = note == null ? null : requireText(note, 'integration_note', 500);
  return transact(filename, store => {
    getById(store.projects, project, 'project');
    if (worktreeId) {
      const worktree = getById(store.worktrees, worktreeId, 'worktree');
      if (worktree.projectId !== project) throw new Error('INTEGRATION_PROJECT_MISMATCH');
    }
    const record = { id: `integration-${crypto.randomUUID()}`, projectId: project,
      worktreeId: worktreeId || null, targetBranch: target, revision: commit, state,
      source: origin, note: message, observedAt: nowIso(), createdAt: nowIso() };
    store.integrations.push(record);
    return record;
  }).result;
}

function recordDeployment({ projectId, environment, revision, state, source, observedAt = null, note = null },
  filename = defaultStorePath()) {
  const project = requireId(projectId, 'project');
  const env = requireText(environment, 'deployment_environment', 80);
  const commit = revision == null ? null : requireText(revision, 'deployment_revision', 80);
  const deployState = requireText(state, 'deployment_state', 80);
  const origin = requireText(source, 'deployment_source', 160);
  const timestamp = observedAt || nowIso();
  if (!Number.isFinite(Date.parse(timestamp))) throw new Error('INVALID_DEPLOYMENT_TIME');
  const message = note == null ? null : requireText(note, 'deployment_note', 500);
  return transact(filename, store => {
    getById(store.projects, project, 'project');
    const record = { id: `deployment-${crypto.randomUUID()}`, projectId: project,
      environment: env, revision: commit, state: deployState, source: origin, note: message,
      observedAt: timestamp, createdAt: nowIso() };
    store.deployments.push(record);
    return record;
  }).result;
}

function listTasks(filename = defaultStorePath()) { return readStore(filename).tasks; }
function listProjects(filename = defaultStorePath()) { return readStore(filename).projects; }
function listReservations(filename = defaultStorePath()) { return readStore(filename).reservations; }

module.exports = { ACTIVE_RESERVATION_STATES, TASK_STATES, addProject, registerWorktree, createTask,
  assignTaskWorktree, linkTaskThread, reserveWorktree, resumeTask, confirmReservation,
  flagReservationForReview, releaseReservation, setTaskStatus, recordIntegration, recordDeployment,
  listTasks, listProjects, listReservations, coordinateWork,
  inspectGitDirectory, worktreeIdFor, sameReservationOwner, git };
