'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { acquireOperationLock } = require('./codex-operation-lock');

const STORE_VERSION = 1;
const COLLECTIONS = Object.freeze([
  'projects', 'tasks', 'worktrees', 'reservations', 'reviews', 'integrations', 'deployments', 'tests', 'handoffs', 'releasePlans',
]);

function defaultStorePath(env = process.env) {
  const dataHome = env.XDG_DATA_HOME || path.join(env.HOME || os.homedir(), '.local', 'share');
  return path.join(dataHome, 'codex-status', 'control-center', 'store.json');
}

function emptyStore() {
  return { version: STORE_VERSION, projects: [], tasks: [], worktrees: [], reservations: [],
    reviews: [], integrations: [], deployments: [], tests: [], handoffs: [], releasePlans: [] };
}

function normalizeStore(input) {
  if (input == null) return emptyStore();
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('CENTER_STORE_INVALID');
  const version = Number(input.version || 0);
  if (version > STORE_VERSION) throw new Error('CENTER_STORE_NEWER_VERSION');
  if (version < 0 || !Number.isInteger(version)) throw new Error('CENTER_STORE_INVALID_VERSION');
  // Version 0 was the empty file format used by the first development builds.
  // Preserve recognized collections and initialize the fields introduced in V1.
  const migrated = { ...input, version: STORE_VERSION };
  for (const collection of COLLECTIONS) {
    if (migrated[collection] == null) migrated[collection] = [];
    if (!Array.isArray(migrated[collection])) throw new Error('CENTER_STORE_INVALID_COLLECTION');
  }
  validateStore(migrated);
  return migrated;
}

function validateStore(store) {
  const ids = new Map();
  for (const collection of COLLECTIONS) {
    const seen = new Set();
    for (const record of store[collection]) {
      if (!record || typeof record !== 'object' || typeof record.id !== 'string' || !record.id ||
          typeof record.createdAt !== 'string') throw new Error('CENTER_STORE_INVALID_RECORD');
      if (seen.has(record.id)) throw new Error('CENTER_STORE_DUPLICATE_ID');
      seen.add(record.id);
    }
    ids.set(collection, seen);
  }
  const projectIds = ids.get('projects');
  const taskIds = ids.get('tasks');
  const worktreeIds = ids.get('worktrees');
  for (const task of store.tasks) {
    if (!projectIds.has(task.projectId)) throw new Error('CENTER_STORE_TASK_PROJECT_MISSING');
    if (task.worktreeId && !worktreeIds.has(task.worktreeId)) throw new Error('CENTER_STORE_TASK_WORKTREE_MISSING');
    if (task.dependsOn && (!Array.isArray(task.dependsOn) || task.dependsOn.some(id => !taskIds.has(id)))) {
      throw new Error('CENTER_STORE_TASK_DEPENDENCY_MISSING');
    }
  }
  for (const worktree of store.worktrees) {
    if (!projectIds.has(worktree.projectId)) throw new Error('CENTER_STORE_WORKTREE_PROJECT_MISSING');
  }
  const activeWorktrees = new Set();
  const activeTasks = new Set();
  for (const reservation of store.reservations) {
    if (!worktreeIds.has(reservation.worktreeId)) throw new Error('CENTER_STORE_RESERVATION_WORKTREE_MISSING');
    if (reservation.taskId && !taskIds.has(reservation.taskId)) throw new Error('CENTER_STORE_RESERVATION_TASK_MISSING');
    if (!['active', 'needs-review', 'released'].includes(reservation.status)) throw new Error('CENTER_STORE_RESERVATION_STATUS_INVALID');
    if (['active', 'needs-review'].includes(reservation.status)) {
      if (activeWorktrees.has(reservation.worktreeId)) throw new Error('CENTER_STORE_WORKTREE_DOUBLE_RESERVED');
      activeWorktrees.add(reservation.worktreeId);
      if (reservation.taskId) {
        if (activeTasks.has(reservation.taskId)) throw new Error('CENTER_STORE_TASK_DOUBLE_RESERVED');
        activeTasks.add(reservation.taskId);
      }
    }
  }
  for (const review of store.reviews) if (!taskIds.has(review.taskId)) throw new Error('CENTER_STORE_REVIEW_TASK_MISSING');
  for (const integration of store.integrations) {
    if (!projectIds.has(integration.projectId)) throw new Error('CENTER_STORE_INTEGRATION_PROJECT_MISSING');
    if (integration.worktreeId && !worktreeIds.has(integration.worktreeId)) throw new Error('CENTER_STORE_INTEGRATION_WORKTREE_MISSING');
  }
  for (const deployment of store.deployments) if (!projectIds.has(deployment.projectId)) throw new Error('CENTER_STORE_DEPLOYMENT_PROJECT_MISSING');
  for (const record of [...store.tests, ...store.handoffs, ...store.releasePlans]) {
    if (!projectIds.has(record.projectId)) throw new Error('CENTER_STORE_EVIDENCE_PROJECT_MISSING');
    if (record.taskId && (!taskIds.has(record.taskId) ||
        store.tasks.find(task => task.id === record.taskId)?.projectId !== record.projectId)) {
      throw new Error('CENTER_STORE_EVIDENCE_TASK_MISMATCH');
    }
  }
  return store;
}

function readStore(filename = defaultStorePath()) {
  try { return normalizeStore(JSON.parse(fs.readFileSync(filename, 'utf8'))); }
  catch (error) {
    if (error?.code === 'ENOENT') return emptyStore();
    if (error?.message?.startsWith('CENTER_STORE_')) throw error;
    throw new Error('CENTER_STORE_INVALID_JSON');
  }
}

function writeStore(filename, value) {
  const normalized = normalizeStore(value);
  const directory = path.dirname(filename);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  fs.chmodSync(directory, 0o700);
  const temporary = path.join(directory, `.${path.basename(filename)}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(normalized, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, filename);
    fs.chmodSync(filename, 0o600);
  } finally { try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
  return normalized;
}

function acquireStoreLock(filename, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try { return acquireOperationLock(`${filename}.lock`); }
    catch (error) {
      if (error.code !== 'ELOCKED' || Date.now() >= deadline) {
        if (error.code === 'ELOCKED') throw new Error('CENTER_STORE_BUSY');
        throw error;
      }
      // Wait synchronously so every CLI, HTTP request, and future adapter can
      // use the same transaction API without yielding a partially read store.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
    }
  }
}

function transact(filename, mutate) {
  if (typeof mutate !== 'function') throw new Error('CENTER_TRANSACTION_REQUIRED');
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const release = acquireStoreLock(filename);
  try {
    const current = readStore(filename);
    const next = structuredClone(current);
    const result = mutate(next);
    validateStore(next);
    writeStore(filename, next);
    return { store: next, result };
  } finally { release(); }
}

module.exports = { COLLECTIONS, STORE_VERSION, defaultStorePath, emptyStore, normalizeStore,
  validateStore, readStore, writeStore, acquireStoreLock, transact };
