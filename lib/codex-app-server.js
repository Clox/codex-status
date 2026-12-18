'use strict';

const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');


function isolatedLaunch(binary, args, { accountsDir, home, legacyPaths = [] }) {
  // Hide other client profiles and known legacy credential locations from this
  // process namespace. Codex still applies its own sandbox to tool executions.
  const mounts = ['--bind', '/', '/', '--tmpfs', accountsDir, '--bind', home, home];
  const fs = require('node:fs');
  for (const target of legacyPaths) {
    try {
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) mounts.push('--tmpfs', target);
      else if (stat.isFile()) mounts.push('--ro-bind', '/dev/null', target);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  // A non-recursive root bind omits /dev submounts. Supply a minimal device
  // filesystem so Codex can launch commands while keeping host devices hidden.
  return { binary: '/usr/bin/bwrap', args: [...mounts, '--dev', '/dev', '--unshare-pid', '--proc', '/proc',
    '--die-with-parent', '--', binary, ...args] };
}

// Keep memory bounded even if a single history response is many times the limit.
// Codex writes one JSON object per line, with the numeric request id first.
function readFrames(stream, receive, oversized, limit = 16 * 1024 * 1024) {
  let parts = [], length = 0, prefix = '';
  stream.setEncoding('utf8');
  stream.on('data', chunk => {
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf('\n', start);
      const part = chunk.slice(start, end < 0 ? chunk.length : end);
      if (prefix.length < 128) prefix += part.slice(0, 128 - prefix.length);
      length += part.length;
      if (length <= limit) parts.push(part);
      else parts.length = 0;
      if (end < 0) break;
      if (length <= limit) receive(parts.join(''));
      else oversized(prefix);
      parts = []; length = 0; prefix = '';
      start = end + 1;
    }
  });
}

class AppServer extends EventEmitter {
  constructor(binary, env, cwd, isolation = null, { userQuestions = false, experimentalApi = false } = {}) {
    super();
    this.pending = new Map();
    this.nextId = 1;
    this.closed = false;
    this.experimentalApi = experimentalApi;
    const args = ['app-server', '--stdio', '-c', 'cli_auth_credentials_store="file"'];
    if (userQuestions) args.push('-c', 'features.default_mode_request_user_input=true');
    const launch = isolation ? isolatedLaunch(binary, args, isolation) : { binary, args };
    this.child = spawn(launch.binary, launch.args, { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    // Never log stderr. It may contain paths or authentication details.
    this.child.stderr.resume();
    this.child.stdin.on('error', () => this.fail('APP_SERVER_DISCONNECTED'));
    this.child.on('error', () => this.fail('APP_SERVER_START_FAILED'));
    this.child.on('exit', () => this.fail('APP_SERVER_DISCONNECTED'));
    readFrames(this.child.stdout, line => {
      if (this.closed) return;
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message.method && Object.hasOwn(message, 'id')) this.emit('request', message);
      else if (message.method) this.emit('notification', message);
      else {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        if (message.error) pending.reject(new Error('APP_SERVER_ERROR_' + (message.error.code ?? 'UNKNOWN')));
        else pending.resolve(message.result);
      }
    }, prefix => {
      // Only a positively identified response can be discarded safely.
      const match = /^\s*\{\s*"id"\s*:\s*(\d+)\s*,\s*"(?:result|error)"\s*:/.exec(prefix);
      if (!match) return this.close();
      const id = Number(match[1]), pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      clearTimeout(pending.timer);
      pending.reject(Error('APP_SERVER_RESPONSE_TOO_LARGE'));
    });
  }
  write(value) {
    if (this.closed) throw Error('APP_SERVER_DISCONNECTED');
    this.child.stdin.write(JSON.stringify(value) + '\n');
  }
  request(method, params = {}) {
    if (this.closed) return Promise.reject(Error('APP_SERVER_DISCONNECTED'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error('APP_SERVER_TIMEOUT'));
      }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      try { this.write({ id, method, params }); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  async initialize() {
    await this.request('initialize', { clientInfo: { name: 'codex_status_dev', version: '0.1.0' },
      ...(this.experimentalApi ? { capabilities: { experimentalApi: true } } : {}) });
    this.write({ method: 'initialized', params: {} });
    return this;
  }
  respond(id, result) { this.write({ id, result }); }
  reject(id) { this.write({ id, error: { code: -32601, message: 'Unsupported client request' } }); }
  fail(reason) {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(Error(reason)); }
    this.pending.clear();
    this.emit('disconnected', reason);
  }
  close() {
    this.fail('APP_SERVER_DISCONNECTED');
    this.child.kill('SIGTERM');
  }
}

module.exports = { AppServer, isolatedLaunch };
