'use strict';

const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { EventEmitter } = require('node:events');

class AppServer extends EventEmitter {
  constructor(binary, env, cwd) {
    super();
    this.pending = new Map();
    this.nextId = 1;
    this.closed = false;
    this.child = spawn(binary, ['app-server', '--stdio', '-c', 'cli_auth_credentials_store="file"'],
      { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    // Never log stderr. It may contain paths or authentication details.
    this.child.stderr.resume();
    this.child.stdin.on('error', () => this.fail('APP_SERVER_DISCONNECTED'));
    this.child.on('error', () => this.fail('APP_SERVER_START_FAILED'));
    this.child.on('exit', () => this.fail('APP_SERVER_DISCONNECTED'));
    this.lines = readline.createInterface({ input: this.child.stdout });
    this.lines.on('line', line => {
      if (line.length > 16 * 1024 * 1024) return this.close();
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
    await this.request('initialize', { clientInfo: { name: 'codex_status_dev', version: '0.1.0' } });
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

module.exports = { AppServer };
