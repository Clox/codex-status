#!/usr/bin/env node
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ClientManager } = require('../lib/codex-client-manager');

async function main() {
  const root = process.env.CODEX_CLIENT_ROOT;
  const storePath = process.env.CODEX_CENTER_STORE;
  if (!root || !storePath || !path.isAbsolute(root) || !path.isAbsolute(storePath)) throw Error('CLIENT_PATH_REQUIRED');
  process.umask(0o077);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const secretPath = path.join(root, 'token');
  if (!fs.existsSync(secretPath)) fs.writeFileSync(secretPath, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  const token = fs.readFileSync(secretPath, 'utf8');
  const socket = path.join(root, 'client.sock');
  const manager = new ClientManager({ root, storePath, binary: process.env.CODEX_CLIENT_BINARY || 'codex' });
  const server = http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const reply = (code, body) => { res.writeHead(code); res.end(JSON.stringify(body)); };
    if (req.method !== 'POST' || req.url !== '/rpc' || req.headers.authorization !== 'Bearer ' + token) {
      return reply(403, { error: 'CLIENT_AUTH_REQUIRED' });
    }
    try {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (Buffer.byteLength(body) > 8 * 1024 * 1024) throw Error('REQUEST_TOO_LARGE');
      }
      reply(200, await manager.dispatch(JSON.parse(body)));
    } catch (error) {
      const code = /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'CLIENT_REQUEST_FAILED';
      reply(400, { error: code });
    }
  });
  // Only remove a stale socket after verifying no listener owns it.
  if (fs.existsSync(socket)) {
    const alive = await new Promise(resolve => {
      const conn = require('node:net').connect(socket);
      conn.once('connect', () => { conn.destroy(); resolve(true); });
      conn.once('error', () => resolve(false));
    });
    if (alive) throw Error('CLIENT_ALREADY_RUNNING');
    if (!fs.lstatSync(socket).isSocket()) throw Error('CLIENT_SOCKET_INVALID');
    fs.unlinkSync(socket);
  }
  server.listen(socket, () => fs.chmodSync(socket, 0o600));
  const stop = () => {
    manager.close();
    server.close(() => { try { fs.unlinkSync(socket); } catch {} process.exit(0); });
    setTimeout(() => process.exit(1), 3000).unref();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
main().catch(() => { console.error('Codex client service failed'); process.exitCode = 1; });
