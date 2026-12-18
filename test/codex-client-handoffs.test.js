'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../lib/codex-client-handoffs');

test('handoffs preserve source and expose summary only on explicit read', () => {
  const state = {}, source = {accountId:'one',threadId:'thread',projectId:'project'};
  const item = h.createHandoff(state, source, '  Review this diff  ', 'Work', 42);
  assert.equal(item.summary, 'Review this diff');
  assert.equal(h.listHandoffs(state)[0].summary, undefined);
  assert.deepEqual(h.getHandoff(state, item.id), item);
  h.deleteHandoff(state, item.id);
  assert.throws(() => h.getHandoff(state, item.id), /HANDOFF_NOT_FOUND/);
});
test('rejects empty or oversized summaries and prototype keys', () => {
  assert.throws(() => h.createHandoff({}, {}, ' ', 'Work'), /INVALID_HANDOFF/);
  assert.throws(() => h.createHandoff({}, {}, 'x'.repeat(20001), 'Work'), /INVALID_HANDOFF/);
  assert.throws(() => h.getHandoff({}, '__proto__'), /HANDOFF_NOT_FOUND/);
});
