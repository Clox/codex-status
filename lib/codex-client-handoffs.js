'use strict';
const crypto = require('node:crypto');

// A handoff is an explicitly reviewed summary. It never contains credentials or
// changes ownership of the source thread.
function createHandoff(state, source, summary, title, now = Date.now()) {
  if (typeof summary !== 'string' || !summary.trim() || summary.length > 20000 ||
      typeof title !== 'string' || !title.trim() || title.length > 160) throw Error('INVALID_HANDOFF');
  state.handoffs ||= {};
  if (Object.keys(state.handoffs).length >= 200) throw Error('HANDOFF_LIMIT');
  const item = { id:crypto.randomUUID(), accountId:source.accountId, threadId:source.threadId,
    projectId:source.projectId, title:title.trim(), summary:summary.trim(), createdAt:now };
  state.handoffs[item.id] = item;
  return item;
}
function listHandoffs(state) {
  return Object.values(state.handoffs || {}).sort((a,b) => b.createdAt-a.createdAt)
    .map(({summary, ...metadata}) => metadata);
}
function getHandoff(state, key) {
  const item = Object.hasOwn(state.handoffs || {}, key) && state.handoffs[key];
  if (!item) throw Error('HANDOFF_NOT_FOUND');
  return item;
}
function deleteHandoff(state, key) {
  getHandoff(state, key); delete state.handoffs[key];
}
module.exports = { createHandoff, listHandoffs, getHandoff, deleteHandoff };
