'use strict';

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { readAccounts, switchInstanceAccount } = require('./codex-center-accounts');

function brokerSocket(home = os.homedir()) {
  return path.join(home, '.local', 'share', 'codex-status-dev', 'broker', 'control.sock');
}

function requestBroker(socketPath, message, timeout = 180000) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let response = '';
    let dispatched = false;
    const connectionFailure = () => reject(new Error(dispatched && message.type === 'switch'
      ? 'BROKER_OUTCOME_UNKNOWN' : 'BROKER_UNAVAILABLE'));
    socket.setTimeout(timeout, () => socket.destroy(new Error('BROKER_TIMEOUT')));
    socket.on('connect', () => {
      dispatched = true;
      socket.write(JSON.stringify(message) + '\n');
    });
    socket.on('data', chunk => {
      response += chunk;
      if (response.length > 8192) socket.destroy(new Error('BROKER_RESPONSE_INVALID'));
      if (response.includes('\n')) {
        try {
          const value = JSON.parse(response.split('\n')[0]);
          socket.end();
          if (value.error) reject(new Error(value.error)); else resolve(value);
        } catch { socket.destroy(new Error('BROKER_RESPONSE_INVALID')); }
      }
    });
    socket.on('error', connectionFailure);
    socket.on('end', () => { if (!response.includes('\n')) connectionFailure(); });
  });
}

function confirmSwitch(account, instance) {
  return new Promise(resolve => {
    const script = path.join(__dirname, '..', 'bin', 'codex-center-broker-confirm.py');
    const child = spawn('/usr/bin/python3', [script, account.label, instance], { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('exit', code => resolve(code === 0));
  });
}

function performSwitch(options) {
  // Let the established switch command finish its own recovery and cleanup.
  return switchInstanceAccount({ ...options, runner: (command, args, settings) =>
    spawnSync(command, args, { ...settings, timeout: 0 }) });
}

function createBroker({ socketPath = brokerSocket(), read = readAccounts, perform = performSwitch,
  confirm = confirmSwitch, loc } = {}) {
  let busy = false;
  const server = net.createServer(socket => {
    let input = '';
    socket.setTimeout(5000, () => socket.destroy());
    socket.on('error', () => {});
    socket.on('data', chunk => {
      input += chunk;
      if (input.length > 4096) { socket.destroy(); return; }
      if (!input.includes('\n')) return;
      socket.removeAllListeners('data');
      socket.setTimeout(0);
      const reply = value => { if (!socket.destroyed) socket.end(JSON.stringify(value) + '\n'); };
      (async () => {
        let message;
        try { message = JSON.parse(input.split('\n')[0]); } catch { throw new Error('BROKER_REQUEST_INVALID'); }
        if (message.type === 'status') return reply({ available: true, operations: ['switch'] });
        if (message.type !== 'switch' || !/^[a-z][a-z0-9-]{0,39}$/.test(message.instanceId || '') ||
            !/^[A-Za-z0-9_-]{24}$/.test(message.accountRef || '') ||
            !/^[A-Za-z0-9_-]{20,100}$/.test(message.secret || '')) throw new Error('BROKER_REQUEST_INVALID');
        if (busy) throw new Error('BROKER_BUSY');
        busy = true;
        try {
          const find = () => read({ loc, secret: message.secret }).accounts.find(a =>
            a.instanceId === message.instanceId && a.accountRef === message.accountRef);
          const account = find();
          if (!account || account.usageQuality !== 'verified') throw new Error('ACCOUNT_UNVERIFIED');
          if (account.active) return reply({ unchanged: true });
          const approved = await confirm(account, account.instanceName);
          if (!approved || socket.destroyed) throw new Error('ACTION_CANCELLED');
          const current = find();
          if (!current || current.usageQuality !== 'verified') throw new Error('ACCOUNT_UNVERIFIED');
          if (current.active) return reply({ unchanged: true });
          // The existing command performs its own account and instance safety checks.
          const result = await perform({ instanceId: message.instanceId, accountRef: message.accountRef,
            secret: message.secret, loc });
          reply({ success: result.success === true });
        } finally { busy = false; }
      })().catch(error => reply({ error: /^[A-Z_]+$/.test(error.message) ? error.message : 'BROKER_ACTION_FAILED' }));
    });
  });
  return { server, async listen() {
    fs.mkdirSync(path.dirname(socketPath), { recursive: true, mode: 0o700 });
    // Never unlink an existing socket on startup. A second broker must fail closed.
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socketPath, resolve); });
    fs.chmodSync(socketPath, 0o600);
  }, async close() {
    await new Promise(resolve => server.close(resolve));
  } };
}

module.exports = { brokerSocket, requestBroker, createBroker };
