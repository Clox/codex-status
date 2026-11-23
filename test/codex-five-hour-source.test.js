'use strict';
require('./test-isolation');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const testConfig = path.join(process.env.XDG_CONFIG_HOME, 'codex-account-switcher');
fs.mkdirSync(testConfig, { recursive: true });
fs.writeFileSync(path.join(testConfig, 'accounts.conf'), '');
const { activationAccounts, credentialForAccount } =
  require('../bin/codex-five-hour-activation-worker');
const { acquireAccountLock, digest, poolPaths, snapshotPath } =
  require('../lib/codex-account-pool');

test('5H worker sources inactive and active accounts from the global pool', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'five-hour-pool-source-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'default-home');
  const loc = { home: root, configHome: path.join(root, 'config'),
    cacheHome: path.join(root, 'cache'), dataHome: path.join(root, 'data') };
  fs.mkdirSync(path.join(home, 'accounts'), { recursive: true });
  fs.writeFileSync(path.join(home, 'accounts', 'registry.json'), JSON.stringify({
    active_account_key: 'key-a',
    accounts: [{ account_key: 'key-a', chatgpt_account_id: 'account-a', email: 'a@example.test' }],
  }));
  const members = ['a', 'b'].map(name => {
    const accountKey = `key-${name}`;
    const accountId = `account-${name}`;
    const bytes = Buffer.from(JSON.stringify({ tokens: { account_id: accountId,
      access_token: `private-token-${name}` } }));
    const target = snapshotPath(poolPaths(loc), accountKey, 1);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
    return { accountKey, accountId, email: `${name}@example.test`, generation: 1,
      credentialUpdatedAt: new Date().toISOString(), snapshotHash: digest(bytes) };
  });
  fs.mkdirSync(path.dirname(poolPaths(loc).registry), { recursive: true });
  fs.writeFileSync(poolPaths(loc).registry, JSON.stringify({ version: 1, accounts: members }));

  const accounts = activationAccounts(home, loc);
  assert.deepEqual(accounts.map(account => account.accountId), ['account-a', 'account-b']);
  assert.equal(credentialForAccount(accounts[1], home, loc), 'private-token-b');
  fs.unlinkSync(path.join(home, 'accounts', 'registry.json'));
  assert.deepEqual(activationAccounts(home, loc).map(account => account.accountId),
    ['account-a', 'account-b']);

  const anotherInstance = { ...loc, home: path.join(root, 'secondary-home') };
  const held = acquireAccountLock(loc, 'key-b');
  try {
    assert.throws(() => acquireAccountLock(anotherInstance, 'key-b'),
      /EXCLUSIVE_CODEX_OPERATION_IN_PROGRESS/);
  } finally { held(); }
});
