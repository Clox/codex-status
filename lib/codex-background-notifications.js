'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dns = require('node:dns/promises');
const https = require('node:https');
const net = require('node:net');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { inboxItems, preparedInboxReleases } = require('./codex-client-inbox');
const { readStore } = require('./codex-center-store');

const execFileAsync = promisify(execFile);
const TYPES = new Set(['completed','question','approval','interrupted','failed','quota','review','blocked','release']);
const MESSAGES = Object.freeze({
  completed:'Ett arbete är färdigt.', question:'En agent behöver ett svar.',
  approval:'Ett godkännande väntar.', interrupted:'Ett arbete har avbrutits.',
  failed:'Ett arbete behöver kontrolleras.', quota:'Ett konto har ett kvotproblem.',
  review:'En granskning väntar.', blocked:'En uppgift är blockerad.', release:'En DEV-release är förberedd.'
});
function privateOrigin(value, { allowPort = false } = {}) {
  let url;
  try { url = new URL(value); } catch { throw Error('NOTIFY_ORIGIN_INVALID'); }
  if (url.protocol !== 'https:' || !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.ts\.net$/.test(url.hostname) ||
      url.username || url.password || (!allowPort && url.port) || url.pathname !== '/' || url.search || url.hash)
    throw Error('NOTIFY_ORIGIN_INVALID');
  return url;
}
function tailnetAddress(address) {
  if (net.isIP(address) === 4) {
    const [a,b] = address.split('.').map(Number);
    return a === 100 && b >= 64 && b <= 127;
  }
  return net.isIP(address) === 6 && /^fd7a:115c:a1e0:/i.test(address);
}
function config(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('NOTIFY_CONFIG_INVALID');
  const types = value.types == null ? [...TYPES] : value.types;
  if (!Array.isArray(types) || types.some(t => !TYPES.has(t))) throw Error('NOTIFY_TYPES_INVALID');
  const desktop = value.desktop === true;
  let mobile = null;
  if (value.mobile?.enabled === true) {
    const origin = privateOrigin(value.mobile.origin);
    const appOrigin = value.mobile.appOrigin ? privateOrigin(value.mobile.appOrigin, {allowPort:true}).origin : null;
    if (!/^[a-zA-Z0-9_-]{24,64}$/.test(value.mobile.topic || '') ||
        !/^tk_[a-zA-Z0-9_-]{16,200}$/.test(value.mobile.token || '')) throw Error('NOTIFY_MOBILE_INVALID');
    mobile = {origin:origin.origin, topic:value.mobile.topic, token:value.mobile.token, appOrigin};
  }
  return {types, desktop, mobile};
}
function readPrivateJson(file, fallback) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || (st.mode & 0o077) || (process.getuid && st.uid !== process.getuid()))
      throw Error('NOTIFY_FILE_PERMISSIONS');
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
function writePrivateJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive:true, mode:0o700});
  const tmp = file + '.' + crypto.randomUUID();
  try {
    fs.writeFileSync(tmp, JSON.stringify(value), {flag:'wx',mode:0o600});
    fs.renameSync(tmp, file);
  } finally { try { fs.unlinkSync(tmp); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
}
async function publishPrivate(mobile, type, { lookup = dns.lookup, request = https.request } = {}) {
  const url = privateOrigin(mobile.origin);
  const addresses = await lookup(url.hostname, {all:true, verbatim:true});
  if (!addresses.length || addresses.some(a => !tailnetAddress(a.address))) throw Error('NOTIFY_NOT_TAILNET');
  const pinned = addresses[0];
  const headers = {Authorization:'Bearer ' + mobile.token, Title:'Tenki',
    'Content-Type':'text/plain; charset=utf-8'};
  if (mobile.appOrigin) headers.Click = privateOrigin(mobile.appOrigin, {allowPort:true}).origin + '/#client';
  const message = MESSAGES[type];
  if (!message) throw Error('NOTIFY_TYPE_INVALID');
  await new Promise((resolve, reject) => {
    const req = request({hostname:url.hostname, port:443, path:'/' + encodeURIComponent(mobile.topic),
      method:'POST', headers, servername:url.hostname, rejectUnauthorized:true,
      // Pin the validated address to prevent a second DNS lookup or rebinding.
      lookup:(_host, options, cb) => options?.all ? cb(null,[pinned]) : cb(null,pinned.address,pinned.family)
    }, res => {
      res.resume();
      res.once('end', () => res.statusCode >= 200 && res.statusCode < 300 ? resolve() : reject(Error('NOTIFY_HTTP_FAILED')));
      res.once('error', reject);
    });
    req.setTimeout(10000, () => req.destroy(Error('NOTIFY_TIMEOUT')));
    req.once('error', reject);
    req.end(message);
  });
}
async function desktopNotify(type, run = execFileAsync) {
  if (!MESSAGES[type]) throw Error('NOTIFY_TYPE_INVALID');
  await run('notify-send', ['--app-name=Tenki','Tenki',MESSAGES[type]], {timeout:10000});
}
function socketAlive(socket) {
  return new Promise(resolve => {
    const conn = net.connect(socket);
    const finish = value => { conn.destroy(); resolve(value); };
    conn.setTimeout(1000, () => finish(false));
    conn.once('connect', () => finish(true));
    conn.once('error', () => finish(false));
  });
}
// Read only the atomically persisted snapshot. Requests are considered live only
// while the client daemon is listening; this worker never answers a request.
async function snapshot(root, storePath, isAlive = socketAlive) {
  const state = readPrivateJson(path.join(root,'state.json'), null);
  if (!state) return [];
  const alive = await isAlive(path.join(root,'client.sock'));
  const pending = new Map((alive ? state.requestJournal || [] : []).filter(e => e.state === 'pending')
    .map(e => [e.key, {accountId:e.accountId,method:e.method,params:{threadId:e.threadId}}]));
  // Running is never a failure notification. Daemon recovery persists an
  // explicit unknown status when the previous run could not be established.
  const status = new Map(Object.entries(state.threads || {}).map(([id,t]) => [id,t.lastStatus]));
  return inboxItems(state, status, pending, readStore(storePath),
    preparedInboxReleases(process.env.CODEX_STATUS_DEV_BASE || path.dirname(path.dirname(root))))
    .filter(i => !i.acknowledged && TYPES.has(i.notificationType))
    .map(i => ({key:i.key,type:i.notificationType}));
}
// Persist successful deliveries per channel. Initial activation baselines
// existing items. Failed deliveries remain eligible for the next poll.
async function deliver(events, cfg, previous, sendDesktop = desktopNotify, sendMobile = publishPrivate) {
  const next = structuredClone(previous || {});
  const active = {desktop:cfg.desktop, mobile:Boolean(cfg.mobile)};
  const failures = [];
  for (const channel of ['desktop','mobile']) {
    if (!active[channel]) { delete next[channel]; continue; }
    const identity = channel === 'mobile' ? crypto.createHash('sha256')
      .update(cfg.mobile.origin + '\0' + cfg.mobile.topic).digest('hex') : 'desktop';
    if (!next[channel] || next[channel].identity !== identity) {
      next[channel] = {identity, seen:events.map(e => e.key).slice(0,2000)};
      continue;
    }
    const seen = new Set(next[channel].seen);
    for (const event of events) {
      if (seen.has(event.key)) continue;
      if (!cfg.types.includes(event.type)) { seen.add(event.key); continue; }
      try {
        if (channel === 'desktop') await sendDesktop(event.type);
        else await sendMobile(cfg.mobile,event.type);
        seen.add(event.key);
      } catch { failures.push(channel); }
    }
    next[channel].seen = [...seen].slice(-2000);
  }
  return {state:next, failures};
}
module.exports = {TYPES, MESSAGES, privateOrigin, tailnetAddress, config, readPrivateJson, writePrivateJson,
  publishPrivate, desktopNotify, snapshot, deliver};
