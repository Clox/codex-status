'use strict';
require('./test-isolation');

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  instanceWorking,
  normalizeAccountRow,
  recommendationLines,
  renderAccountTableRow,
  statusLabel,
  WORK_SPINNER,
} = require('../lib/codex-status-render');
const { rankAccounts, recommendAccount } = require('../lib/codex-account-ranking');

const NOW_MS = 1_800_000_000_000;
const columns = { account: 5, plan: 24, fiveHour: 30, weekly: 44, activity: 60 };

function normalize({ serverEntry = null, account = null, nowMs = NOW_MS } = {}) {
  const visible = '* 01 account-c@example.com Plus  -             -               Now';
  return normalizeAccountRow({
    visible,
    lineIndex: 2,
    rowMatch: visible.match(/^\s*\*?\s*0?(\d+)\s+/),
    columns,
    accounts: account ? [account] : [],
    serverUsageByAccountId: serverEntry ? { 'account-c': serverEntry } : {},
    exhaustionByAccountId: {},
    resetCreditsByAccountId: { 'account-c': { availableCount: 0, detailsComplete: true } },
    nowMs,
    cacheHealth: { healthy: true },
    configuredAccountNumber: matched => matched ? '3' : '-',
    formatRemaining: epoch => {
      const minutes = Math.ceil((epoch * 1000 - nowMs) / 60_000);
      return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
    },
  });
}

function normalizeExhausted({ serverEntry, account }) {
  const visible = '* 01 account-c@example.com Plus  -             -               Now';
  return normalizeAccountRow({
    visible,
    lineIndex: 2,
    rowMatch: visible.match(/^\s*\*?\s*0?(\d+)\s+/),
    columns,
    accounts: [account],
    serverUsageByAccountId: { 'account-c': serverEntry },
    exhaustionByAccountId: { 'account-c': { verified: true, pool: 'account' } },
    resetCreditsByAccountId: {},
    nowMs: NOW_MS,
    cacheHealth: { healthy: true },
    configuredAccountNumber: () => '3',
    formatRemaining: () => '2:00',
  });
}

function render(row, { pending = false } = {}) {
  return renderAccountTableRow(row, {
    columns,
    accountWidth: 28,
    statusWidth: 5,
    resetWidth: 8,
    fiveHourWidth: 15,
    weeklyWidth: 17,
    scoreWidth: 5,
    nowMs: NOW_MS,
    pending,
  });
}

test('work indicator requires a live verified instance and a matching active turn identity', () => {
  const instance = { roots: [{ pid: 1 }], verifiedRoots: [{ pid: 1 }] };
  const active = { accountId: 'account-c', accountKey: 'key-c' };
  const turn = { state: 'running', threadId: 'thread', turnId: 'turn',
    accountId: 'account-c', accountKey: 'key-c' };
  const events = { worker: { heartbeatAtMs: NOW_MS }, activeTurns: { one: turn } };
  assert.equal(instanceWorking(instance, active, events, NOW_MS), true);
  assert.equal(instanceWorking({ ...instance, roots: [] }, active, events, NOW_MS), false);
  assert.equal(instanceWorking({ ...instance, verifiedRoots: [] }, active, events, NOW_MS), false);
  assert.equal(instanceWorking(instance, active, { ...events, worker: { heartbeatAtMs: 0 } }, NOW_MS), false);
  assert.equal(instanceWorking(instance, active, { ...events, activeTurns: {
    one: { ...turn, accountId: 'another' },
  } }, NOW_MS), false);
  assert.equal(instanceWorking(instance, active, { ...events, activeTurns: {
    one: { ...turn, accountKey: 'another' },
  } }, NOW_MS), false);
  assert.equal(instanceWorking(instance, active, { ...events, activeTurns: {
    one: { ...turn, state: 'completed' },
  } }, NOW_MS), false);
});

test('verified working OK cell has a spinner while error and pending states keep their status', () => {
  const row = normalize({
    account: { account_key: 'key-c', chatgpt_account_id: 'account-c', email: 'account-c@example.com' },
    serverEntry: {
      primary: { remainingPercent: 80, resetsAt: NOW_MS / 1000 + 3600 },
      secondary: { remainingPercent: 70, resetsAt: NOW_MS / 1000 + 86400 },
      refresh: { lastSuccessAt: NOW_MS, lastAttemptAt: NOW_MS, errorKind: null, consecutiveFailures: 0 },
    },
  });
  const ranked = rankAccounts([row], { nowMs: NOW_MS })[0];
  assert.equal(statusLabel(ranked), 'OK');
  assert.match(render({ ...ranked, working: true }), new RegExp(`OK${WORK_SPINNER}`));
  assert.doesNotMatch(render({ ...ranked, working: false }), new RegExp(WORK_SPINNER));
  assert.doesNotMatch(render({ ...ranked, working: true }, { pending: 'WAIT/' }), new RegExp(WORK_SPINNER));
  assert.doesNotMatch(render({ ...ranked, working: true, verifiedExhausted: true }), new RegExp(WORK_SPINNER));
});

test('repair followed by fresh refresh uses server usage despite missing registry last_usage', () => {
  const account = {
    account_key: 'user-c::account-c',
    chatgpt_account_id: 'account-c',
    email: 'account-c@example.com',
    alias: '',
  };
  const row = normalize({
    account,
    serverEntry: {
      primary: { remainingPercent: 100, resetsAt: NOW_MS / 1000 + 5 * 3600 },
      secondary: { remainingPercent: 11, resetsAt: NOW_MS / 1000 + 12 * 3600 },
      refresh: {
        lastSuccessAt: NOW_MS,
        lastAttemptAt: NOW_MS,
        lastErrorAt: null,
        errorKind: null,
        httpStatus: 200,
        consecutiveFailures: 0,
      },
    },
  });
  const ranked = rankAccounts([row], { nowMs: NOW_MS });
  const output = render(ranked[0]);

  assert.equal(row.usageQuality, 'verified');
  assert.match(output, /\x1b\[1;32m OK {2}\x1b\[0m(?:\x1b\[1m)?│/);
  assert.match(output, /account-c@example\.c/);
  assert.match(output.replace(/\x1b\[[0-9;]*m/g, ''), /100%█████\(5:00\)/);
  assert.match(output.replace(/\x1b\[[0-9;]*m/g, ''), /11%▌ {4}\(12:00\)/);
  assert.doesNotMatch(output, /\bPlus\b/);
  assert.equal(recommendAccount(ranked).action, 'stay');
});

test('missing or unmapped data still renders inside the normalized schema', () => {
  const row = normalize();
  const ranked = rankAccounts([row], { nowMs: NOW_MS });
  const output = render(ranked[0]);
  const recommendation = recommendAccount(ranked);

  assert.equal(row.usageQuality, 'unverified');
  assert.equal(row.errorKind, 'identity-unmatched');
  assert.match(output, /account-c@example\.c/);
  assert.doesNotMatch(output, /\bPlus\b/);
  assert.match(output.replace(/\x1b\[[0-9;]*m/g, ''), /ERROR│\s+\?\s*│\s+-│\s+-│ERROR/);
  assert.equal(recommendation.action, 'none');
  assert.equal(recommendation.reason, 'active-unverified');
  assert.deepEqual(recommendationLines(recommendation).map(line => line.replace(/\x1b\[[0-9;]*m/g, '')), [
    'RECOMMENDATION: Waiting for verified server usage',
  ]);
});

test('missing recommendation object still renders an explicit waiting reason', () => {
  assert.deepEqual(recommendationLines(null).map(line => line.replace(/\x1b\[[0-9;]*m/g, '')), [
    'RECOMMENDATION: Waiting for verified server usage',
  ]);
});

test('active marker stays primary while only account text is bold and separators stay neutral', () => {
  const account = { chatgpt_account_id: 'account-c', email: 'account-c@example.com' };
  const serverEntry = {
    primary: { remainingPercent: 78, resetsAt: NOW_MS / 1000 + 7200 },
    secondary: { remainingPercent: 42, resetsAt: NOW_MS / 1000 + 7200 },
    ordinaryUsageAllowed: true,
    ordinaryUsageAllowedObserved: true,
    refresh: { lastSuccessAt: NOW_MS, lastAttemptAt: NOW_MS, errorKind: null, consecutiveFailures: 0 },
  };
  const output = render(rankAccounts([normalize({ account, serverEntry })], { nowMs: NOW_MS })[0]);
  const plain = output.replace(/\x1b\[[0-9;]*m/g, '');
  assert.match(output, /^\x1b\[1m/);
  assert.match(output, /\x1b\[38;2;[^m]+m[^\x1b]+\x1b\[0m\x1b\[1m/);
  assert.match(output, /\x1b\[0m$/);
  assert.match(plain, /^\*01/);
  assert.match(plain, /│ OK {2}│/);
  assert.doesNotMatch(plain, /ACTIVE|ACTE/);
  assert.match(plain, /78%███▉/);
  assert.match(plain, /42%██▏/);
  assert.equal(Array.from(plain).length, 92);
  assert.deepEqual(Array.from(plain)
    .map((character, index) => character === '│' ? index : null)
    .filter(Number.isInteger), [28, 34, 43, 59, 77, 83]);
  assert.doesNotMatch(output, /\x1b\[38;2;[^m]+m│/);
});

test('instance-use marker overrides primary recommendation active state per row', () => {
  const row = rankAccounts([normalize({
    account: { chatgpt_account_id: 'account-c', email: 'account-c@example.com' },
  })], { nowMs: NOW_MS })[0];
  const inAnotherInstance = render({ ...row, active: false, usedByInstance: true });
  assert.match(inAnotherInstance, /^\x1b\[1m/);
  assert.match(inAnotherInstance.replace(/\x1b\[[0-9;]*m/g, ''), /^\*01 /);
  const unused = render({ ...row, active: true, usedByInstance: false });
  assert.match(unused.replace(/\x1b\[[0-9;]*m/g, ''), /^ 01 /);
  assert.doesNotMatch(unused, /^\x1b\[1m/);
});

test('pending switch uses a compact spinner frame without moving the active marker or recoloring quota cells', () => {
  const account = { chatgpt_account_id: 'account-c', email: 'account-c@example.com' };
  const serverEntry = {
    primary: { remainingPercent: 78, resetsAt: NOW_MS / 1000 + 7200 },
    secondary: { remainingPercent: 42, resetsAt: NOW_MS / 1000 + 7200 },
    ordinaryUsageAllowed: true,
    ordinaryUsageAllowedObserved: true,
    refresh: { lastSuccessAt: NOW_MS, lastAttemptAt: NOW_MS, errorKind: null, consecutiveFailures: 0 },
  };
  const row = rankAccounts([normalize({ account, serverEntry })], { nowMs: NOW_MS })[0];
  row.active = false;
  const output = render(row, { pending: 'WAIT\\' });
  const plain = output.replace(/\x1b\[[0-9;]*m/g, '');
  assert.match(plain, /^ 01/);
  assert.match(plain, /WAIT\\/);
  assert.match(output, /\x1b\[1;33mWAIT\\/);
  assert.match(output, /\x1b\[38;2;/);
  assert.doesNotMatch(output, /\x1b\[1;32mOK/);
});

test('OK status is never used for stale, unverified, explicitly unusable, or exhausted accounts', () => {
  const account = { chatgpt_account_id: 'account-c', email: 'account-c@example.com' };
  const base = {
    primary: { remainingPercent: 78, resetsAt: NOW_MS / 1000 + 7200 },
    secondary: { remainingPercent: 42, resetsAt: NOW_MS / 1000 + 7200 },
  };
  const stale = normalize({ account, serverEntry: {
    ...base,
    refresh: { lastSuccessAt: NOW_MS - 4 * 60_000, lastAttemptAt: NOW_MS, errorKind: 'network', consecutiveFailures: 1 },
  } });
  const unusable = normalize({ account, serverEntry: {
    ...base,
    ordinaryUsageAllowed: false,
    ordinaryUsageAllowedObserved: true,
    refresh: { lastSuccessAt: NOW_MS, lastAttemptAt: NOW_MS, errorKind: null, consecutiveFailures: 0 },
  } });
  const exhausted = normalizeExhausted({ account, serverEntry: {
    ...base,
    refresh: { lastSuccessAt: NOW_MS, lastAttemptAt: NOW_MS, errorKind: null, consecutiveFailures: 0 },
  } });

  assert.doesNotMatch(render(rankAccounts([stale], { nowMs: NOW_MS })[0]), /\x1b\[1;32mOK/);
  assert.doesNotMatch(render(rankAccounts([unusable], { nowMs: NOW_MS })[0]), /\x1b\[1;32mOK/);
  assert.doesNotMatch(render(rankAccounts([normalize()], { nowMs: NOW_MS })[0]), /\x1b\[1;32mOK/);
  assert.doesNotMatch(render(rankAccounts([exhausted], { nowMs: NOW_MS })[0]), /\x1b\[1;32mOK/);
});

test('fresh explicit server rate limit gives EXHAU without a terminal observer event', () => {
  const account = { chatgpt_account_id: 'account-c', email: 'account-c@example.com' };
  const base = {
    primary: { remainingPercent: 0, resetsAt: NOW_MS / 1000 + 7200 },
    secondary: { remainingPercent: 56, resetsAt: NOW_MS / 1000 + 86400 },
    refresh: { lastSuccessAt: NOW_MS, lastAttemptAt: NOW_MS, errorKind: null, consecutiveFailures: 0 },
  };
  const reached = normalize({ account, serverEntry: {
    ...base, rateLimitReachedTypeObserved: true,
    rateLimitReachedType: { type: 'rate_limit_reached', details: 'default' },
  } });
  assert.equal(reached.verifiedExhausted, false);
  assert.equal(statusLabel(reached), 'EXHAU');
  assert.match(render(rankAccounts([reached], { nowMs: NOW_MS })[0]), /\x1b\[1;31mEXHAU/);
  assert.notEqual(statusLabel(normalize({ account, serverEntry: base })), 'EXHAU');
  assert.notEqual(statusLabel(normalize({ account, serverEntry: {
    ...base, rateLimitReachedTypeObserved: true,
    rateLimitReachedType: { type: 'rate_limit_reached' },
    refresh: { ...base.refresh, lastSuccessAt: NOW_MS - 4 * 60_000 },
  } })), 'EXHAU');
});

test('verified account-level exhaustion is rendered without inventing a 5H or weekly pool', () => {
  const account = { chatgpt_account_id: 'account-c', email: 'account-c@example.com' };
  const serverEntry = {
    primary: { remainingPercent: 0, resetsAt: NOW_MS / 1000 + 7200 },
    secondary: { remainingPercent: 20, resetsAt: NOW_MS / 1000 + 7200 },
    refresh: { lastSuccessAt: NOW_MS, lastAttemptAt: NOW_MS, errorKind: null, consecutiveFailures: 0 },
  };
  const row = normalizeExhausted({ account, serverEntry });
  const ranked = rankAccounts([row], { nowMs: NOW_MS });
  const output = render(ranked[0]);
  assert.equal(row.verifiedExhausted, true);
  const plain = output.replace(/\x1b\[[0-9;]*m/g, '');
  assert.match(plain, /EXHAU/);
  assert.match(plain, /0%\s{5}\(2:00\)/);
  assert.match(plain, /20%█\s{4}\(2:00\)/);
  assert.doesNotMatch(output, /EXHAUSTED/);
  assert.equal(recommendAccount(ranked).reason, 'insufficient-verified-data');
});

test('renders confirmed synthetic moving 5H and weekly deadlines as READY and START', () => {
  const account = {
    account_key: 'user-c::account-c',
    chatgpt_account_id: 'account-c',
    email: 'account-c@example.com',
    alias: '',
  };
  const firstAt = NOW_MS - 60_000;
  const serverEntry = {
    primary: { remainingPercent: 100, resetsAt: NOW_MS / 1000 + 18_000 },
    secondary: { remainingPercent: 100, resetsAt: NOW_MS / 1000 + 604_800 },
    observations: {
      primary: [
        {
          observedAtMs: firstAt,
          serverObservedAtMs: firstAt,
          usedPercent: 0,
          limitWindowSeconds: 18_000,
          resetAfterSeconds: 18_000,
          resetAt: firstAt / 1000 + 18_000,
        },
        {
          observedAtMs: NOW_MS,
          serverObservedAtMs: NOW_MS,
          usedPercent: 0,
          limitWindowSeconds: 18_000,
          resetAfterSeconds: 18_000,
          resetAt: NOW_MS / 1000 + 18_000,
        },
      ],
      secondary: [
        {
          observedAtMs: firstAt,
          serverObservedAtMs: firstAt,
          usedPercent: 0,
          limitWindowSeconds: 604_800,
          resetAfterSeconds: 604_800,
          resetAt: firstAt / 1000 + 604_800,
        },
        {
          observedAtMs: NOW_MS,
          serverObservedAtMs: NOW_MS,
          usedPercent: 0,
          limitWindowSeconds: 604_800,
          resetAfterSeconds: 604_800,
          resetAt: NOW_MS / 1000 + 604_800,
        },
      ],
    },
    refresh: {
      lastSuccessAt: NOW_MS,
      lastAttemptAt: NOW_MS,
      lastErrorAt: null,
      errorKind: null,
      httpStatus: 200,
      consecutiveFailures: 0,
    },
  };

  for (const offset of [0, 10_000, 70_000]) {
    const row = normalize({ account, serverEntry, nowMs: NOW_MS + offset });
    const ranked = rankAccounts([row], { nowMs: NOW_MS + offset });
    assert.equal(row.fiveHourDormant, true);
    assert.equal(row.weeklyDormant, true);
    assert.equal(ranked[0].needsActivation, true);
    assert.equal(row.fiveHour, '100%█████ READY');
    assert.equal(row.weekly, '100%█████ READY');
    assert.match(render(ranked[0]), /START/);
    assert.doesNotMatch(row.fiveHour, /4:59|5:00|5:01/);
    assert.doesNotMatch(row.weekly, /167:59|168:00|168:01/);
  }
});

test('renders a fixed active 100 percent weekly deadline as a normal countdown', () => {
  const account = {
    account_key: 'user-c::account-c',
    chatgpt_account_id: 'account-c',
    email: 'account-c@example.com',
    alias: '',
  };
  const firstAt = NOW_MS - 60_000;
  const fixedResetAt = NOW_MS / 1000 + 604_800;
  const serverEntry = {
    primary: { remainingPercent: 50, resetsAt: NOW_MS / 1000 + 9_000 },
    secondary: { remainingPercent: 100, resetsAt: fixedResetAt },
    observations: {
      secondary: [
        {
          observedAtMs: firstAt,
          serverObservedAtMs: firstAt,
          usedPercent: 0,
          limitWindowSeconds: 604_800,
          resetAfterSeconds: 604_800,
          resetAt: fixedResetAt,
        },
        {
          observedAtMs: NOW_MS,
          serverObservedAtMs: NOW_MS,
          usedPercent: 0,
          limitWindowSeconds: 604_800,
          resetAfterSeconds: 604_740,
          resetAt: fixedResetAt,
        },
      ],
    },
    refresh: {
      lastSuccessAt: NOW_MS,
      lastAttemptAt: NOW_MS,
      lastErrorAt: null,
      errorKind: null,
      httpStatus: 200,
      consecutiveFailures: 0,
    },
  };
  const row = normalize({ account, serverEntry });
  const ranked = rankAccounts([row], { nowMs: NOW_MS });

  assert.equal(row.weeklyDormant, false);
  assert.equal(row.weekly, '100%█████(168:00)');
  assert.equal(ranked[0].needsActivation, false);
});
