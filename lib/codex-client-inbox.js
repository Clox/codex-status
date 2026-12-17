'use strict';
const crypto = require('node:crypto');
const keyFor = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 32);
function preparedInboxReleases(base) {
  if (!base) return [];
  try {return require('./codex-client-release').list(base).filter(r=>r.status==='prepared').slice(0,100);}
  catch {return [];}
}

function inboxItems(state, status, pending, store, releases = []) {
  const items = [];
  function add(source, category, title, at, target, actionable = false, notificationType = null) {
    const key = keyFor(source);
    items.push({ key, category, title, at: Number(at) || 0, target, actionable, notificationType,
      acknowledged: !actionable && category !== 'result' && Boolean(state.inboxAck[key]) });
  }
  for (const [threadId, meta] of Object.entries(state.threads)) {
    if (meta.archived) continue;
    const target = { threadId, accountId: meta.accountId, projectId: meta.projectId };
    const current = status.get(threadId);
    if (['failed','interrupted','unknown'].includes(current)) {
      add('status:' + threadId + ':' + current + ':' + (meta.completedAt || meta.lastTurnId || 'unknown'),
        current === 'unknown' ? 'unknown' : 'problem', meta.title || threadId, meta.completedAt || 0, target, false,
        current === 'interrupted' ? 'interrupted' : 'failed');
    } else if (meta.completedAt > (meta.readAt || 0)) {
      add('result:' + threadId + ':' + meta.completedAt, 'result', meta.title || threadId, meta.completedAt, target, false, 'completed');
    }
  }
  for (const [key, p] of pending) {
    const meta = state.threads[p.params.threadId];
    add('request:' + key, 'waiting', meta?.title || p.params.threadId,
      state.requestJournal.find(e => e.key === key)?.createdAt || 0,
      { threadId: p.params.threadId, accountId: p.accountId, projectId: meta?.projectId, requestKey: key }, true, p.method === 'item/tool/requestUserInput' ? 'question' : 'approval');
  }
  for (const e of state.requestJournal) if (['expired','uncertain'].includes(e.state)) {
    const meta = state.threads[e.threadId];
    add('recovery:' + e.key, 'problem', 'Utgången begäran · ' + (meta?.title || e.threadId),
      e.endedAt || e.createdAt, { threadId: e.threadId, accountId: e.accountId, projectId: meta?.projectId }, false, 'failed');
  }
  for (const task of store.tasks || []) if (['review','blocked'].includes(task.status)) {
    add('task:' + task.id + ':' + task.status + ':' + task.updatedAt, task.status === 'review' ? 'review' : 'problem',
      task.title, Date.parse(task.updatedAt), { taskId: task.id, projectId: task.projectId, worktreeId:task.worktreeId }, false,
      task.status === 'review' ? 'review' : 'blocked');
  }
  for (const r of store.reservations || []) if (r.status === 'needs-review' && !r.taskId) {
    add('reservation:' + r.id + ':' + r.reviewReason, 'review', 'Granska arbetskopia · ' + r.worktreeId,
      Date.parse(r.updatedAt || r.createdAt), { worktreeId: r.worktreeId }, false, 'review');
  }
  for (const [accountId, issue] of Object.entries(state.accountIssues || {})) {
    add('account:' + accountId + ':' + issue.code + ':' + issue.at, 'problem',
      issue.code + ' · ' + (state.accounts.find(a => a.id === accountId)?.name || accountId), issue.at, { accountId }, false, issue.code === 'QUOTA_LIMIT' ? 'quota' : 'failed');
  }
  for (const release of releases) {
    add('release:' + release.id + ':' + release.commit, 'review', 'Förberedd DEV-release · ' + release.id,
      release.createdAt, {releaseId:release.id}, false, 'release');
  }
  return items.sort((a,b) => Number(b.actionable)-Number(a.actionable) || b.at-a.at || a.key.localeCompare(b.key));
}
module.exports = { inboxItems, preparedInboxReleases };
