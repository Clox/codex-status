'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const QRCode = require('./vendor/qrcode');
const levels = require('./vendor/qrcode/QRErrorCorrectLevel');

const CODE_MS = 5 * 60 * 1000;
const DEVICE_MS = 180 * 24 * 60 * 60 * 1000;
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const normalize = value => String(value || '').toUpperCase().replace(/[ -]/g, '');

function qrDataUrl(value) {
  const qr = new QRCode(-1, levels.M);
  qr.addData(value); qr.make();
  const size = qr.getModuleCount(), paths = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++)
    if (qr.isDark(y, x)) paths.push('M' + (x + 4) + ' ' + (y + 4) + 'h1v1h-1z');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + (size + 8) + ' ' + (size + 8) +
    '" shape-rendering="crispEdges"><path fill="white" d="M0 0h' + (size + 8) + 'v' + (size + 8) +
    'H0z"/><path fill="black" d="' + paths.join('') + '"/></svg>';
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

class MobilePairing {
  constructor({ root, origin, now = Date.now }) {
    this.root = root; this.origin = origin; this.now = now; this.codes = new Map();
    this.attempts = 0; this.window = now(); this.devices = [];
    if (!root) return;
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    fs.chmodSync(root, 0o700);
    this.file = path.join(root, 'devices.json');
    if (fs.existsSync(this.file)) {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (data.version !== 1 || !Array.isArray(data.devices)) throw Error('MOBILE_DEVICES_INVALID');
      this.devices = data.devices;
    }
  }
  save() {
    if (!this.file) return;
    const tmp = this.file + '.' + crypto.randomUUID();
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, devices: this.devices }), { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  list() {
    return this.devices.filter(d => d.expires > this.now()).map(({ id, name, created, lastSeen, expires }) =>
      ({ id, name, created, lastSeen, expires }));
  }
  issue() {
    for (const [key, expires] of this.codes) if (expires <= this.now()) this.codes.delete(key);
    if (this.codes.size >= 5) throw Error('PAIRING_CODE_LIMIT');
    let code;
    do { code = Array.from({ length: 10 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join(''); }
    while (this.codes.has(hash(code)));
    const expires = this.now() + CODE_MS;
    this.codes.set(hash(code), expires);
    const display = code.slice(0, 5) + '-' + code.slice(5);
    return { code: display, expires, origin: this.origin, qr: qrDataUrl(this.origin + '/pair#code=' + code) };
  }
  exchange(code, name) {
    if (this.now() - this.window >= 60000) { this.window = this.now(); this.attempts = 0; }
    if (++this.attempts > 10) throw Error('PAIRING_RATE_LIMIT');
    code = normalize(code);
    if (code.length !== 10 || !this.codes.has(hash(code)) || this.codes.get(hash(code)) <= this.now())
      throw Error('PAIRING_CODE_INVALID');
    if (this.list().length >= 50) throw Error('DEVICE_LIMIT');
    this.codes.delete(hash(code));
    const token = crypto.randomBytes(32).toString('hex'), time = this.now();
    this.devices = this.devices.filter(d => d.expires > time);
    this.devices.push({ id: crypto.randomUUID(), name: String(name || 'Mobil enhet').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 80),
      tokenHash: hash(token), created: time, lastSeen: time, expires: time + DEVICE_MS });
    this.save();
    return token;
  }
  authenticate(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return false;
    const key = hash(token), d = this.devices.find(x => x.tokenHash === key && x.expires > this.now());
    if (!d) return false;
    if (this.now() - d.lastSeen > 300000) { d.lastSeen = this.now(); this.save(); }
    return true;
  }
  revokeToken(token) {
    if (!token) return;
    const device = this.devices.find(d => d.tokenHash === hash(token));
    if (device) this.revoke(device.id);
  }
  revoke(id) {
    const count = this.devices.length;
    this.devices = this.devices.filter(d => d.id !== id);
    if (count === this.devices.length) throw Error('DEVICE_NOT_FOUND');
    this.save();
    return {};
  }
  admin(body) {
    if (body?.action === 'list') return this.list();
    if (body?.action === 'issue') return this.issue();
    if (body?.action === 'revoke') return this.revoke(body.id);
    throw Error('INVALID_PAIRING_ACTION');
  }
}

function listenPairingAdmin(root, pairing) {
  const socket = path.join(root, 'admin.sock');
  if (fs.existsSync(socket)) {
    if (!fs.lstatSync(socket).isSocket()) throw Error('PAIRING_SOCKET_INVALID');
    // The gateway exclusively owns this socket while its HTTP port is bound.
    fs.unlinkSync(socket);
  }
  const server = net.createServer(conn => {
    let data = '';
    conn.setTimeout(5000, () => conn.destroy());
    conn.on('data', chunk => {
      data += chunk;
      if (data.length > 1024) return conn.destroy();
      if (!data.includes('\n')) return;
      try { conn.end(JSON.stringify({ result: pairing.admin(JSON.parse(data.trim())) })); }
      catch (e) { conn.end(JSON.stringify({ error: /^[A-Z_]+$/.test(e.message) ? e.message : 'PAIRING_ERROR' })); }
    });
    conn.on('error', () => {});
  });
  server.listen(socket, () => fs.chmodSync(socket, 0o600));
  server.on('close', () => { try { fs.unlinkSync(socket); } catch {} });
  return server;
}

function pairingAdminRequest(root, body) {
  return new Promise((resolve, reject) => {
    const conn = net.connect(path.join(root, 'admin.sock'));
    let data = '';
    conn.setTimeout(5000, () => conn.destroy(Error('PAIRING_UNAVAILABLE')));
    conn.on('connect', () => conn.write(JSON.stringify(body) + '\n'));
    conn.on('data', chunk => { data += chunk; if (data.length > 1000000) conn.destroy(Error('PAIRING_ERROR')); });
    conn.on('end', () => {
      try { const reply = JSON.parse(data); if (reply.error) reject(Error(reply.error)); else resolve(reply.result); }
      catch { reject(Error('PAIRING_UNAVAILABLE')); }
    });
    conn.on('error', () => reject(Error('PAIRING_UNAVAILABLE')));
  });
}
module.exports = { MobilePairing, listenPairingAdmin, pairingAdminRequest, DEVICE_MS, CODE_MS, qrDataUrl };
