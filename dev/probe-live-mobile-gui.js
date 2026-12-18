#!/usr/bin/env node
'use strict';
// Read-only navigation in a fresh browser profile. Creates and revokes only its own test device.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const origin = process.argv[2];
if (!origin || !/^https:\/\/[a-z0-9.-]+\.ts\.net(?::\d+)?$/.test(origin)) {
  console.error('Ange den privata Tailscale-adressen.'); process.exit(64);
}
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-live-mobile-'));
const name = 'DEV GUI-prov ' + crypto.randomUUID();
const sleep = ms => new Promise(r => setTimeout(r, ms));
let chrome, ws, admin, device;
async function main() {
  const local = 'http://127.0.0.1:8767';
  const bootstrap = await (await fetch(local + '/api/bootstrap')).json();
  admin = async body => {
    const response = await fetch(local + '/api/mobile-pairing', { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-codex-center-token': bootstrap.token },
      body: JSON.stringify(body) });
    const result = await response.json(); if (!response.ok) throw Error(result.error); return result;
  };
  const issued = await admin({ action: 'issue' });
  assert.equal(issued.origin, origin);
  chrome = spawn(process.env.CHROME_BIN || 'google-chrome', ['--headless=new', '--no-sandbox',
    '--disable-dev-shm-usage', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
  const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  ws = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let sequence = 0; const pending = new Map();
  ws.onmessage = event => {
    const msg = JSON.parse(event.data), item = pending.get(msg.id);
    if (!item) return;
    pending.delete(msg.id); msg.error ? item.reject(Error(msg.error.message)) : item.resolve(msg.result);
  };
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error('BROWSER_EVALUATION_FAILED');
    return result.result.value;
  };
  const wait = async expression => {
    for (let i = 0; i < 300; i++) {
      if (await evaluate(expression).catch(() => false)) return;
      await sleep(100);
    }
    const page = await evaluate("location.pathname + ' ' + document.title + ' ' + (document.body?.innerText || '').slice(0, 180)").catch(() => 'unavailable');
    throw Error('BROWSER_TIMEOUT ' + expression + ' ' + page);
  };
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
  const code = issued.code.replace('-', '');
  await cdp('Page.navigate', { url: origin + '/pair#code=' + code });
  await wait("!!document.querySelector('#pair-code')?.value");
  await evaluate("document.querySelector('#device-name').value=" + JSON.stringify(name) +
    "; document.querySelector('#pair-form').requestSubmit()");
  await wait("!!document.querySelector('.client-new')");
  device = (await admin({ action: 'list' })).find(d => d.name === name); assert.ok(device);
  await cdp('Page.reload'); await wait("!!document.querySelector('.client-new')");
  await evaluate("location.hash='projects'"); await wait("location.hash==='#projects'");
  await evaluate("location.hash='client'"); await wait("!!document.querySelector('.client-new')");
  await evaluate('history.back()'); await wait("location.hash==='#projects'");
  await evaluate('history.forward()'); await wait("location.hash==='#client' && !!document.querySelector('.client-new')");
  const manifest = await cdp('Page.getAppManifest'); assert.equal(JSON.parse(manifest.data).display, 'standalone');
  await admin({ action: 'revoke', id: device.id }); device = null;
  assert.equal(await evaluate("fetch('/api/bootstrap').then(r=>r.status)"), 401);
  console.log('Live Tailscale Chrome: pairing, persistent cookie, back/forward, PWA manifest and revocation OK');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(async () => {
  if (admin) {
    try {
      const owned = (await admin({ action: 'list' })).find(d => d.name === name);
      if (owned) await admin({ action: 'revoke', id: owned.id });
    } catch { process.exitCode = 1; }
  }
  ws?.close(); chrome?.kill('SIGTERM');
  await sleep(400); fs.rmSync(profile, { recursive: true, force: true });
});
