'use strict';
require('./test-isolation');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  assertAccountNotVerifiedExhausted,
  verifiedExhaustionForAccount,
} = require('../lib/codex-activation-account');

const ACCOUNT_ID = 'account-a';

function verifiedExhaustion(overrides = {}) {
  return {
    accountId: ACCOUNT_ID,
    verified: true,
    errorKind: 'usageLimitExceeded',
    willRetry: false,
    turnStatus: 'failed',
    threadIdentityVerified: true,
    observedAtMs: 1_000,
    ...overrides,
  };
}

test('only the complete terminal usageLimitExceeded invariant blocks activation', () => {
  const state = { exhaustions: { [ACCOUNT_ID]: verifiedExhaustion() } };
  assert.equal(verifiedExhaustionForAccount(state, ACCOUNT_ID)?.observedAtMs, 1_000);
  for (const incomplete of [
    verifiedExhaustion({ verified: false }),
    verifiedExhaustion({ willRetry: true }),
    verifiedExhaustion({ turnStatus: 'completed' }),
    verifiedExhaustion({ errorKind: 'other' }),
    verifiedExhaustion({ threadIdentityVerified: false }),
  ]) {
    assert.equal(verifiedExhaustionForAccount({ exhaustions: { [ACCOUNT_ID]: incomplete } }, ACCOUNT_ID), null);
  }
});

test('persistent exhaustion guard fails closed without treating a percentage as exhaustion', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'activation-exhaustion-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const stateFile = path.join(root, 'turn-events.json');
  fs.writeFileSync(stateFile, JSON.stringify({
    exhaustions: {},
    usage: { remainingPercent: 0 },
  }));
  assert.doesNotThrow(() => assertAccountNotVerifiedExhausted(stateFile, ACCOUNT_ID));

  fs.writeFileSync(stateFile, JSON.stringify({
    exhaustions: { [ACCOUNT_ID]: verifiedExhaustion() },
  }));
  assert.throws(() => assertAccountNotVerifiedExhausted(stateFile, ACCOUNT_ID), /ACCOUNT_VERIFIED_EXHAUSTED/);
  assert.throws(() => assertAccountNotVerifiedExhausted(path.join(root, 'missing.json'), ACCOUNT_ID), /ACTIVATION_EXHAUSTION_STATE_UNVERIFIED/);
});

test('fresh verified quota recovery supersedes an older terminal exhaustion only with explicit server clearance', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'activation-recovery-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const stateFile = path.join(root, 'turn-events.json');
  const now = Date.now();
  fs.writeFileSync(stateFile, JSON.stringify({
    exhaustions: { [ACCOUNT_ID]: verifiedExhaustion({ observedAtMs: now - 120_000 }) },
  }));
  const observation = at => ({ observedAtMs: at, serverObservedAtMs: at,
    usedPercent: 0, limitWindowSeconds: 18_000, resetAfterSeconds: 18_000,
    resetAt: at / 1000 + 18_000 });
  const entry = { primary: { remainingPercent: 100 }, secondary: { remainingPercent: 50 },
    rateLimitReachedTypeObserved: true, rateLimitReachedType: null,
    observations: { primary: [observation(now - 60_000), observation(now)] },
    refresh: { lastSuccessAt: now, errorKind: null, consecutiveFailures: 0 } };
  const cache = { worker: { heartbeatAtMs: now }, accounts: { [ACCOUNT_ID]: entry } };
  assert.doesNotThrow(() => assertAccountNotVerifiedExhausted(stateFile, ACCOUNT_ID, cache));
  entry.rateLimitReachedType = { type: 'rate_limit_reached' };
  assert.throws(() => assertAccountNotVerifiedExhausted(stateFile, ACCOUNT_ID, cache),
    /ACCOUNT_VERIFIED_EXHAUSTED/);
});
