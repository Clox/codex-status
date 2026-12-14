'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  identityFromAuth,
  locations,
  makeRows,
  readAccounts,
  render,
} = require('../windows/codex-status');

function tempDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'codex-status-windows-'));
}

function writeJson(filename, value) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, `${JSON.stringify(value)}\n`);
}

function token(payload) {
  return `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;
}

test('Windows locations use Windows user profile and application data directories', () => {
  const root = tempDirectory();
  const home = path.join(root, 'user');
  const result = locations({
    USERPROFILE: home,
    APPDATA: path.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
  });
  assert.equal(result.codexHome, path.join(home, '.codex'));
  assert.equal(result.configHome, path.join(home, 'AppData', 'Roaming', 'codex-status'));
  assert.equal(result.cacheHome, path.join(home, 'AppData', 'Local', 'codex-status', 'cache'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('identity extraction reads account ID and email from auth tokens', () => {
  const identity = identityFromAuth({ tokens: {
    access_token: 'access-secret',
    id_token: token({
      'https://api.openai.com/auth': { chatgpt_account_id: 'acct-1' },
      'https://api.openai.com/profile': { email: 'person@example.test' },
    }),
  } });
  assert.deepEqual(identity, {
    accountId: 'acct-1',
    label: 'person@example.test',
    accessToken: 'access-secret',
  });
});

test('current Windows auth is enough for a read-only account row when no account registry exists', () => {
  const root = tempDirectory();
  const env = {
    USERPROFILE: path.join(root, 'user'),
    APPDATA: path.join(root, 'roaming'),
    LOCALAPPDATA: path.join(root, 'local'),
  };
  const loc = locations(env);
  writeJson(loc.authPath, { tokens: {
    account_id: 'acct-current',
    access_token: 'synthetic-token',
    id_token: token({ email: 'current@example.test' }),
  } });
  const state = readAccounts(loc, { authAvailable: false });
  const rows = makeRows(state, {}, 1_800_000_000_000);
  assert.equal(state.activeAccountId, 'acct-current');
  assert.equal(state.switchReady, false);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].label, 'current@example.test');
  assert.match(render(state, rows), /Install codex-auth/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('registered account rows show verified cached quota and active account', () => {
  const root = tempDirectory();
  const env = {
    USERPROFILE: path.join(root, 'user'),
    APPDATA: path.join(root, 'roaming'),
    LOCALAPPDATA: path.join(root, 'local'),
  };
  const loc = locations(env);
  writeJson(loc.authPath, { tokens: { account_id: 'acct-1', access_token: 'token-one' } });
  writeJson(loc.registryPath, {
    accounts: [
      { account_key: 'key-1', chatgpt_account_id: 'acct-1', email: 'one@example.test' },
      { account_key: 'key-2', chatgpt_account_id: 'acct-2', email: 'two@example.test' },
    ],
    active_account_key: 'key-1',
  });
  writeJson(loc.usagePath, {
    version: 3,
    lastAttemptAtMs: 1_800_000_000_000,
    worker: { heartbeatAtMs: 1_800_000_000_000 },
    accounts: {
      'acct-1': {
        primary: { remainingPercent: 78, resetsAt: 1_800_018_000 },
        secondary: { remainingPercent: 62, resetsAt: 1_800_604_800 },
        refresh: { lastSuccessAt: 1_800_000_000_000, lastAttemptAt: 1_800_000_000_000, consecutiveFailures: 0 },
      },
      'acct-2': {
        primary: { remainingPercent: 30, resetsAt: 1_800_018_000 },
        secondary: { remainingPercent: 20, resetsAt: 1_800_604_800 },
        refresh: { lastSuccessAt: 1_800_000_000_000, lastAttemptAt: 1_800_000_000_000, consecutiveFailures: 0 },
      },
    },
  });
  const accountState = readAccounts(loc, { authAvailable: true });
  assert.equal(accountState.activeAccountId, 'acct-1');
  assert.equal(accountState.switchReady, true);
  const rows = makeRows(accountState, JSON.parse(fs.readFileSync(loc.usagePath, 'utf8')), 1_800_000_000_000);
  assert.equal(rows[0].usageQuality, 'verified');
  assert.equal(rows[0].active, true);
  const text = render(accountState, rows, '', 1_800_000_000_000, null, '', { instances: [] });
  assert.match(text, /one@example\.test/);
  assert.match(text, /78%/);
  assert.match(text, /62%/);
  assert.match(text, /\(5:00\)/);
  assert.match(text, /\(168:00\)/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('Windows account helper runner passes account selectors as arguments', { skip: process.platform !== 'win32' }, () => {
  const root = tempDirectory();
  const command = path.join(root, 'codex-auth.cmd');
  const packageEntry = path.join(root, 'node_modules', '@loongphy', 'codex-auth', 'bin', 'codex-auth.js');
  fs.mkdirSync(path.dirname(packageEntry), { recursive: true });
  fs.writeFileSync(command, '@echo off\r\n');
  fs.writeFileSync(packageEntry, "process.exit(process.argv.slice(2).join('|') === 'switch|person+test@example.test&other' ? 0 : 13);\n");
  const { runCodexAuth, resolveCodexAuth } = require('../windows/codex-status');
  assert.deepEqual(resolveCodexAuth(command), { executable: process.execPath, prefixArgs: [packageEntry] });
  const result = runCodexAuth(command, ['switch', 'person+test@example.test&other']);
  assert.equal(result.status, 0);
  fs.rmSync(root, { recursive: true, force: true });
});
