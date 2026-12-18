'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const { readStore } = require('./codex-center-store');

// A directory match identifies a checkout, never the intent or identity of a task.
function coordinationView(threads, store) {
  return (threads || []).map(thread => {
    const cwd = thread.cwd && path.isAbsolute(thread.cwd) ? path.resolve(thread.cwd) : null;
    const matches = cwd ? store.worktrees.filter(w => cwd === w.path || cwd.startsWith(w.path + path.sep))
      .sort((a, b) => b.path.length - a.path.length) : [];
    const checkout = matches[0] || null;
    const task = store.tasks.find(t => (t.codexThreadIds || []).includes(thread.id)) || null;
    const reservation = checkout && store.reservations.find(r => r.worktreeId === checkout.id &&
      ['active', 'needs-review'].includes(r.status));
    const mismatch = Boolean(task && checkout && task.projectId !== checkout.projectId);
    return { instanceId: thread.instanceId, threadId: thread.id, projectId: checkout?.projectId || thread.project?.id || null,
      worktreeId: checkout?.id || null, taskId: task?.id || null, reservationId: reservation?.id || null,
      state: mismatch ? 'project-mismatch' : task && reservation?.taskId === task.id ? 'reserved' :
        task ? 'linked' : checkout ? 'checkout-observed' : 'unclassified',
      intent: 'unknown' };
  });
}

// Completion is an observed turn result, independent of task completion and Desktop read receipts.
function resultEvents(threads, previous, now = Date.now()) {
  const state = structuredClone(previous || { initializedAt: now, seen: {}, results: [] });
  const seen = {};
  const terminal = new Set(['completed', 'failed', 'aborted', 'interrupted', 'limited']);
  for (const thread of threads || []) {
    const activity = thread.activity || {};
    const at = Number(activity.observedAtMs);
    if (!terminal.has(activity.state) || !Number.isFinite(at) || at <= 0 || at > now) continue;
    const key = thread.instanceId + ':' + thread.id;
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify([key, activity.state, at])).digest('hex').slice(0, 24);
    seen[key] = fingerprint;
    if (state.seen[key] !== fingerprint && at >= state.initializedAt &&
        !state.results.some(r => r.id === fingerprint)) {
      state.results.push({ id: fingerprint, instanceId: thread.instanceId, threadId: thread.id,
        state: activity.state, at, acknowledged: false });
    }
  }
  state.seen = seen;
  state.results = state.results.sort((a, b) => b.at - a.at).slice(0, 500);
  return state;
}

// Persist only identifiers and observed relationships. Intent remains unknown
// until an agent explicitly invokes coordinateWork.
function registerObservations(threads, store, previous = {}, now = Date.now()) {
  const next = { ...previous };
  let changed = false;
  for (const view of coordinationView(threads, store)) {
    const key = view.instanceId + ':' + view.threadId;
    const old = next[key];
    const signature = JSON.stringify(view);
    if (!old || old.signature !== signature || now - old.lastSeenAt >= 300000) {
      next[key] = { ...view, signature, firstSeenAt: old?.firstSeenAt || now, lastSeenAt: now };
      changed = true;
    }
  }
  const entries = Object.entries(next).sort((a, b) => b[1].lastSeenAt - a[1].lastSeenAt);
  return { observations: Object.fromEntries(entries.slice(0, 4000)), changed: changed || entries.length > 4000 };
}

function verifyObservedOwner({ threadId, instanceId, projectId }, threads, store) {
  const thread = (threads || []).find(t => t.id === threadId && t.instanceId === instanceId);
  if (!thread) throw new Error('THREAD_INSTANCE_NOT_OBSERVED');
  const view = coordinationView([thread], store)[0];
  if (!view.projectId || view.projectId !== projectId) throw new Error('THREAD_PROJECT_UNVERIFIED');
  return view;
}

module.exports = { coordinationView, resultEvents, registerObservations, verifyObservedOwner };
