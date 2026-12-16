'use strict';
require('./test-isolation');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { createBroker, requestBroker } = require('../lib/codex-center-broker');

test('manual broker requires confirmation and revalidates before invoking the existing switch', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'broker-test-'));
  const socketPath = path.join(root, 'control.sock');
  const message = { type: 'switch', instanceId: 'default', accountRef: 'a'.repeat(24), secret: 'b'.repeat(32) };
  let approved = false, switched = 0, quality = 'verified', reads = 0;
  const broker = createBroker({ socketPath,
    read: () => { reads++; return { accounts: [{ instanceId: 'default', instanceName: 'Test',
      accountRef: message.accountRef, label: 'Synthetic', active: false, usageQuality: quality }] }; },
    confirm: async () => approved,
    perform: async () => { switched++; return { success: true }; } });
  await broker.listen();
  t.after(async () => { await broker.close(); fs.rmSync(root, { recursive: true, force: true }); });
  assert.equal((await requestBroker(socketPath, { type: 'status' })).available, true);
  await assert.rejects(requestBroker(socketPath, message), /ACTION_CANCELLED/);
  assert.equal(switched, 0);
  approved = true;
  quality = 'stale';
  await assert.rejects(requestBroker(socketPath, message), /ACCOUNT_UNVERIFIED/);
  quality = 'verified';
  assert.equal((await requestBroker(socketPath, message)).success, true);
  assert.equal(switched, 1);
  assert.ok(reads >= 4);
  await assert.rejects(requestBroker(socketPath, { ...message, type: 'exec' }), /BROKER_REQUEST_INVALID/);
  assert.equal(fs.statSync(socketPath).mode & 0o777, 0o600);
});

test('broker rejects a changed account after confirmation', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'broker-test-'));
  const socketPath = path.join(root, 'control.sock');
  let quality = 'verified', switched = 0;
  const broker = createBroker({ socketPath,
    read: () => ({ accounts: [{ instanceId: 'default', instanceName: 'Test', accountRef: 'a'.repeat(24),
      label: 'Synthetic', active: false, usageQuality: quality }] }),
    confirm: async () => { quality = 'stale'; return true; },
    perform: async () => { switched++; return { success: true }; } });
  await broker.listen();
  t.after(async () => { await broker.close(); fs.rmSync(root, { recursive: true, force: true }); });
  await assert.rejects(requestBroker(socketPath, { type: 'switch', instanceId: 'default',
    accountRef: 'a'.repeat(24), secret: 'b'.repeat(32) }), /ACCOUNT_UNVERIFIED/);
  assert.equal(switched, 0);
});

test('a disconnected switch has an unknown outcome and must not be retried automatically', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'broker-test-'));
  const socketPath = path.join(root, 'control.sock');
  let requests = 0;
  const server = net.createServer(socket => socket.once('data', () => { requests++; socket.end(); }));
  await new Promise(resolve => server.listen(socketPath, resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); fs.rmSync(root, { recursive: true, force: true }); });
  await assert.rejects(requestBroker(socketPath, { type: 'switch' }), /BROKER_OUTCOME_UNKNOWN/);
  assert.equal(requests, 1);
});
