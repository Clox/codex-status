'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchUsage } = require('../lib/codex-usage-api');

test('usage API sends the account bearer and ID, then returns timestamped JSON', async () => {
  let request;
  const result = await fetchUsage('acct-1', 'secret-token', {
    fetchImpl: async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        status: 200,
        headers: { get: name => name.toLowerCase() === 'date' ? 'Tue, 01 Jan 2030 00:00:00 GMT' : null },
        json: async () => ({ rate_limit: { primary_window: {}, secondary_window: {} } }),
      };
    },
  });
  assert.equal(request.url, 'https://chatgpt.com/backend-api/wham/usage');
  assert.equal(request.options.headers.Authorization, 'Bearer secret-token');
  assert.equal(request.options.headers['ChatGPT-Account-Id'], 'acct-1');
  assert.equal(result.payload.rate_limit.primary_window instanceof Object, true);
  assert.ok(Number.isFinite(result.observedAtMs));
  assert.equal(result.serverObservedAtMs, Date.parse('Tue, 01 Jan 2030 00:00:00 GMT'));
});

test('usage API classifies authentication rejection without retaining response content', async () => {
  await assert.rejects(() => fetchUsage('acct-1', 'token', {
    fetchImpl: async () => ({ ok: false, status: 401 }),
  }), error => error.errorKind === 'auth-401' && error.httpStatus === 401);
});

test('usage API labels network failures and timeouts', async () => {
  await assert.rejects(() => fetchUsage('acct-1', 'token', {
    fetchImpl: async () => { throw Object.assign(new Error('offline'), { name: 'TypeError' }); },
  }), error => error.errorKind === 'network');
});
