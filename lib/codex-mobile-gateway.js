'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { MobilePairing } = require('./codex-mobile-pairing');

const COOKIE = '__Host-codex-status';
const DEVICE_SECONDS = 180 * 24 * 60 * 60;
const CLIENT_ACTIONS = new Set(['overview','events','register','rename-account','preference','account','login',
  'logout','inventory','models','modes','list','start','worktree','register-tree','mark-read','read',
  'resume','fork','archive','rename','interrupt','compact','send','steer','respond','draft/read','draft/write',
  'composer/read','composer/write','composer/preferences/read','composer/preferences/write','history/search',
  'legacy/read','legacy/check','legacy/adopt',
  'handoff/list','handoff/read','handoff/create','handoff/delete','handoff/context','queue/read','queue/update','queue/run','recovery/list','recovery/dismiss','inbox/list','inbox/ack',
  'release/list','release/status','release/check','release/prepare','file/read','file/artifact','worktree/diff']);
const GET_PATHS = new Set(['/', '/entry.js', '/operations.js', '/app.js', '/client.js', '/dialogs.mjs', '/workspace-layout.js', '/project-navigation.mjs', '/composer-sync.mjs', '/navigation.css', '/styles.css',
  '/operations.css', '/release-ui.js', '/browser-notifications.mjs', '/client.css', '/api/bootstrap', '/api/operations', '/api/overview', '/api/accounts',
  '/api/events', '/api/projects', '/api/tasks', '/api/queue', '/api/threads', '/api/worktrees']);
const GOVERNANCE_ACTIONS = new Set(['governance-task-create','governance-task-update','governance-task-status',
  'governance-test','governance-verify-integration','governance-release-check','governance-release-prepare',
  'governance-handoff','governance-handoff-accept','governance-deployment']);
const PUBLIC = new Map([
  ['/pair', ['mobile-pair.html', 'text/html; charset=utf-8']],
  ['/mobile-pair.js', ['mobile-pair.js', 'text/javascript; charset=utf-8']],
  ['/mobile.css', ['mobile.css', 'text/css; charset=utf-8']],
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json']],
  ['/mobile-icon-180.png', ['mobile-icon-180.png', 'image/png']],
  ['/mobile-icon-192.png', ['mobile-icon-192.png', 'image/png']],
  ['/mobile-icon-512.png', ['mobile-icon-512.png', 'image/png']],
  ['/mobile-icon.svg', ['mobile-icon.svg', 'image/svg+xml']],
  ['/mobile-sw.js', ['mobile-sw.js', 'text/javascript; charset=utf-8']],
  ['/mobile-offline.html', ['mobile-offline.html', 'text/html; charset=utf-8']],
  ['/mobile-client.js', ['mobile-client.js', 'text/javascript; charset=utf-8']]
]);
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

function createMobileGateway({ origin, pairingRoot, pairing, upstreamPort = 8767, now = Date.now }) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || !/^[a-z0-9.-]+\.ts\.net$/.test(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw Error('TAILNET_HTTPS_ORIGIN_REQUIRED');
  const expectedOrigin = url.origin;
  const devices = pairing || new MobilePairing({ root: pairingRoot, origin: expectedOrigin, now });
  function headers() {
    return { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin',
      'x-frame-options': 'DENY', 'content-security-policy': CSP };
  }
  function reply(res, code, body, type = 'text/plain; charset=utf-8', extra = {}) {
    res.writeHead(code, { ...headers(), 'content-type': type, ...extra }); res.end(body);
  }
  function token(req) {
    return (req.headers.cookie || '').split(';').map(s => s.trim())
      .find(s => s.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  }
  function redirect(res, location) { return reply(res, 303, '', undefined, { location }); }
  function errorPage(res, status, message) {
    return reply(res, status, '<!doctype html><html lang="sv"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tenki</title><link rel="stylesheet" href="/mobile.css"><main><h1>Tenki</h1><p>' + message + '</p><p><a href="/">Till huvudvyn</a></p><p><a href="/pair">Parkoppla enhet</a></p></main></html>', 'text/html; charset=utf-8');
  }
  async function body(req, limit) {
    const parts = []; let size = 0;
    for await (const part of req) {
      size += part.length; if (size > limit) throw Error('BODY_TOO_LARGE'); parts.push(part);
    }
    return Buffer.concat(parts);
  }
  const server = http.createServer(async (req, res) => {
    try {
      if (req.headers.host !== url.host) return reply(res, 403, 'Fel värd.');
      const target = new URL(req.url, expectedOrigin);
      if (target.origin !== expectedOrigin || req.url.startsWith('//')) return reply(res, 400, 'Ogiltig adress.');
      if (req.method === 'POST' && req.headers.origin !== expectedOrigin) return reply(res, 403, 'Ogiltigt ursprung.');
      if (req.method === 'GET' && PUBLIC.has(target.pathname) && !target.search) {
        const [file, type] = PUBLIC.get(target.pathname);
        return reply(res, 200, fs.readFileSync(path.join(__dirname, '..', 'web', 'codex-center', file)), type,
          target.pathname === '/mobile-sw.js' ? { 'service-worker-allowed': '/' } : {});
      }
      if (target.pathname === '/pair/exchange' && req.method === 'POST' && !target.search) {
        let form;
        try { form = JSON.parse((await body(req, 2048)).toString()); }
        catch { return reply(res, 400, JSON.stringify({ error: 'INVALID_REQUEST' }), 'application/json'); }
        try {
          const value = devices.exchange(form.code, form.name);
          return reply(res, 200, JSON.stringify({ ok: true }), 'application/json',
            { 'set-cookie': COOKIE + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + DEVICE_SECONDS });
        } catch (e) {
          return reply(res, e.message === 'PAIRING_RATE_LIMIT' ? 429 : 400,
            JSON.stringify({ error: e.message }), 'application/json');
        }
      }
      // Old form destinations are safe GET redirects; legacy POSTs never authenticate.
      if (['/login','/logout'].includes(target.pathname) && req.method === 'GET')
        return redirect(res, devices.authenticate(token(req)) ? '/' : '/pair');
      if (target.pathname === '/login' && req.method === 'POST') return redirect(res, '/pair');
      const authenticated = devices.authenticate(token(req));
      if (!authenticated) {
        if (req.method === 'GET' && (target.pathname === '/' || req.headers['sec-fetch-dest'] === 'document'))
          return redirect(res, '/pair');
        return reply(res, 401, JSON.stringify({ error: 'PAIRING_REQUIRED' }), 'application/json');
      }
      if (target.pathname === '/logout' && req.method === 'POST') {
        devices.revokeToken(token(req));
        return reply(res, 303, '', undefined, { 'set-cookie': COOKIE + '=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0', location: '/pair' });
      }
      let payload;
      if (req.method === 'POST' && target.pathname === '/api/client' && !target.search) {
        payload = await body(req, 8 * 1024 * 1024);
        let action; try { action = JSON.parse(payload.toString()).action; } catch { return reply(res, 400, 'Ogiltig begäran.'); }
        if (!CLIENT_ACTIONS.has(action)) return reply(res, 403, JSON.stringify({ error: 'ACTION_NOT_ALLOWED' }), 'application/json');
      } else if (req.method === 'POST' && target.pathname === '/api/operations/action' && !target.search) {
        payload = await body(req, 16384);
        let action; try { action = JSON.parse(payload.toString()); } catch { return reply(res, 400, 'Ogiltig begäran.'); }
        if (!GOVERNANCE_ACTIONS.has(action?.type) && (!['pin-project','pin-thread','hide-project'].includes(action?.type) ||
            typeof action.id !== 'string' || !action.id || action.id.length > 200 || typeof action.enabled !== 'boolean')
          )
          return reply(res, 403, JSON.stringify({ error: 'ACTION_NOT_ALLOWED' }), 'application/json');
      } else if (req.method !== 'GET' || !GET_PATHS.has(target.pathname) ||
          (target.search && !['/api/worktrees'].includes(target.pathname))) {
        if (req.method === 'GET' && req.headers['sec-fetch-dest'] === 'document') return redirect(res, '/');
        return errorPage(res, 404, 'Sidan kunde inte hittas.');
      }
      const forwarded = { host: '127.0.0.1:' + upstreamPort };
      for (const name of ['accept','content-type','x-codex-center-token']) if (req.headers[name]) forwarded[name] = req.headers[name];
      if (req.method === 'POST') { forwarded.origin = 'http://127.0.0.1:' + upstreamPort; forwarded['content-length'] = payload.length; }
      const proxy = http.request({ host: '127.0.0.1', port: upstreamPort, path: target.pathname + target.search,
        method: req.method, headers: forwarded }, upstream => {
        const safe = headers();
        for (const name of ['content-type','content-length']) if (upstream.headers[name]) safe[name] = upstream.headers[name];
        res.writeHead(upstream.statusCode, safe); upstream.pipe(res);
      });
      proxy.on('error', () => {
        if (!res.headersSent) {
          if (target.pathname.startsWith('/api/')) reply(res, 503, JSON.stringify({ error: 'SERVICE_UNAVAILABLE' }), 'application/json');
          else errorPage(res, 503, 'Tjänsten är tillfälligt otillgänglig.');
        } else res.destroy();
      });
      res.on('close', () => proxy.destroy()); proxy.end(payload);
    } catch { if (!res.headersSent) reply(res, 400, 'Ogiltig begäran.'); else res.destroy(); }
  });
  server.pairing = devices;
  return server;
}
module.exports = { createMobileGateway, CLIENT_ACTIONS };
