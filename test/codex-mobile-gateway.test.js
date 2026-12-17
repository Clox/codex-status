'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMobileGateway } = require('../lib/codex-mobile-gateway');
const { MobilePairing, listenPairingAdmin, pairingAdminRequest } = require('../lib/codex-mobile-pairing');
const origin = 'https://test.ts.net:8447', host = 'test.ts.net:8447';
function listen(server) { return new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port))); }
function close(server) { return new Promise(r => server.close(r)); }
function temporary(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mobile-pair-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
function request(port, route, { method = 'GET', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: route, method, headers: { host, ...headers } }, res => {
      let text = ''; res.on('data', x => text += x);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject); req.end(body);
  });
}
test('pairing is one-use, expires, persists hashed devices and supports immediate revocation', async t => {
  const root = temporary(t);
  let now = 1000000;
  const pairing = new MobilePairing({ root, origin, now: () => now });
  const issued = pairing.issue();
  assert.match(issued.code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.match(issued.qr, /^data:image\/svg\+xml;base64,/);
  const token = pairing.exchange(issued.code, 'Telefon');
  assert.throws(() => pairing.exchange(issued.code), /PAIRING_CODE_INVALID/);
  assert.equal(pairing.authenticate(token), true);
  assert.equal(fs.readFileSync(path.join(root, 'devices.json'), 'utf8').includes(token), false);
  assert.equal(fs.statSync(path.join(root, 'devices.json')).mode & 0o777, 0o600);
  const restarted = new MobilePairing({ root, origin, now: () => now });
  assert.equal(restarted.authenticate(token), true);
  const admin = listenPairingAdmin(root, restarted);
  await new Promise(r => admin.once('listening', r));
  try {
    const list = await pairingAdminRequest(root, { action: 'list' });
    assert.equal(list[0].name, 'Telefon');
    assert.equal('tokenHash' in list[0], false);
    await pairingAdminRequest(root, { action: 'revoke', id: list[0].id });
    assert.equal(restarted.authenticate(token), false);
  } finally { await close(admin); }
  const expired = restarted.issue();
  now += 300001;
  assert.throws(() => restarted.exchange(expired.code), /PAIRING_CODE_INVALID/);
});
test('gateway protects APIs and handles browser history without exposing administration', async t => {
  const root = temporary(t);
  assert.throws(() => createMobileGateway({ origin: 'http://public.example' }), /TAILNET/);
  const seen = [];
  const upstream = http.createServer((req, res) => { seen.push(req.headers); res.end('upstream'); });
  const up = await listen(upstream);
  let now = 1000;
  const gateway = createMobileGateway({ origin, pairingRoot: root, upstreamPort: up, now: () => now });
  const port = await listen(gateway);
  t.after(async () => { await close(gateway); await close(upstream); });
  assert.equal((await request(port, '/', { headers: { host: 'evil.ts.net' } })).status, 403);
  const landing = await request(port, '/');
  assert.equal(landing.status, 303); assert.equal(landing.headers.location, '/pair');
  assert.match((await request(port, '/pair')).text, /Engångskod/);
  assert.equal((await request(port, '/api/bootstrap')).status, 401);
  assert.equal((await request(port, '/pair/exchange', { method: 'POST', body: '{}' })).status, 403);
  const code = gateway.pairing.issue().code;
  const login = await request(port, '/pair/exchange', { method: 'POST', headers: { origin }, body: JSON.stringify({ code, name: 'Telefon' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers['set-cookie'][0];
  assert.match(cookie, /Secure; HttpOnly; SameSite=Strict; Max-Age=/);
  const headers = { cookie: cookie.split(';')[0], origin };
  assert.equal((await request(port, '/api/bootstrap', { headers })).text, 'upstream');
  for (const route of ['/login', '/logout', '/old-page']) {
    const result = await request(port, route, { headers: { ...headers, 'sec-fetch-dest': 'document' } });
    assert.equal(result.status, 303); assert.equal(result.headers.location, '/');
  }
  assert.equal((await request(port, '/api/unknown', { headers })).status, 404);
  assert.equal((await request(port, '/api/mobile-pairing', { method: 'POST', headers, body: '{"action":"issue"}' })).status, 404);
  assert.equal((await request(port, '/api/client', { method: 'POST', headers: { ...headers, origin: 'https://evil.ts.net' }, body: '{"action":"send"}' })).status, 403);
  assert.equal((await request(port, '/api/client', { method: 'POST', headers, body: '{"action":"maintenance-lock"}' })).status, 403);
  assert.equal((await request(port, '/api/operations/action', { method: 'POST', headers,
    body: '{"type":"pin-project","id":"example","enabled":true}' })).status, 200);
  for (const type of ['pin-thread', 'hide-project']) {
    assert.equal((await request(port, '/api/operations/action', { method: 'POST', headers,
      body: JSON.stringify({ type, id:'account:thread', enabled:true }) })).status, 200);
  }
  assert.equal((await request(port, '/api/operations/action', { method: 'POST', headers,
    body: '{"type":"pin-thread","id":"","enabled":true}' })).status, 403);
  assert.equal((await request(port, '/api/operations/action', { method: 'POST', headers,
    body: '{"type":"preferences","notifications":true}' })).status, 403);
  assert.equal((await request(port, '/api/operations/action', { method: 'POST', headers,
    body: '{"type":"pin-project","id":"example","enabled":"true"}' })).status, 403);
  assert.equal((await request(port, '/api/client', { method: 'POST', headers, body: '{"action":"send"}' })).status, 200);
  assert.equal(seen.at(-1).origin, 'http://127.0.0.1:' + up);
  assert.equal(seen.at(-1).cookie, undefined);
  const manifest = await request(port, '/manifest.webmanifest');
  assert.equal(JSON.parse(manifest.text).display, 'standalone');
  assert.equal((await request(port, '/mobile-sw.js')).headers['service-worker-allowed'], '/');
  const device = gateway.pairing.list()[0];
  gateway.pairing.revoke(device.id);
  assert.equal((await request(port, '/api/bootstrap', { headers })).status, 401);
  assert.equal((await request(port, '/', { headers })).headers.location, '/pair');
  for (let i = 0; i < 9; i++) assert.throws(() => gateway.pairing.exchange('BAD'), /PAIRING_CODE_INVALID/);
  assert.throws(() => gateway.pairing.exchange('BAD'), /PAIRING_RATE_LIMIT/);
  now += 60001;
  assert.throws(() => gateway.pairing.exchange('BAD'), /PAIRING_CODE_INVALID/);
});
