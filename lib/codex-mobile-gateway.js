'use strict';

const crypto = require('node:crypto');
const http = require('node:http');

const COOKIE = '__Host-codex-status';
const SESSION_MS = 8 * 60 * 60 * 1000;
const CLIENT_ACTIONS = new Set(['overview','events','register','rename-account','preference','account','login',
  'logout','inventory','models','list','start','worktree','register-tree','mark-read','read',
  'resume','fork','archive','rename','interrupt','send','steer','respond','draft/read','draft/write']);
const GET_PATHS = new Set(['/', '/entry.js', '/operations.js', '/app.js', '/client.js', '/styles.css',
  '/operations.css', '/client.css', '/api/bootstrap', '/api/operations', '/api/overview', '/api/accounts',
  '/api/events', '/api/projects', '/api/tasks', '/api/queue', '/api/threads', '/api/worktrees']);

function digest(value) { return crypto.createHash('sha256').update(value).digest(); }
function equal(a, b) { return crypto.timingSafeEqual(digest(a), digest(b)); }
function createMobileGateway({ origin, pairingKey, upstreamPort = 8767, now = Date.now }) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || !/^[a-z0-9.-]+\.ts\.net$/.test(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw Error('TAILNET_HTTPS_ORIGIN_REQUIRED');
  if (typeof pairingKey !== 'string' || !/^[a-f0-9]{64}$/.test(pairingKey)) throw Error('PAIRING_KEY_INVALID');
  const expectedOrigin = url.origin, sessions = new Map();
  let attempts = 0, windowStart = now();
  function reply(res, code, body, type = 'text/plain; charset=utf-8', extra = {}) {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin', 'x-frame-options': 'DENY',
      'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      ...extra });
    res.end(body);
  }
  function authenticated(req) {
    const cookie = (req.headers.cookie || '').split(';').map(s=>s.trim()).find(s=>s.startsWith(COOKIE+'='));
    if (!cookie) return false;
    const token = cookie.slice(COOKIE.length+1), key = digest(token).toString('hex');
    const expires = sessions.get(key);
    if (!expires || expires <= now()) { sessions.delete(key); return false; }
    return true;
  }
  async function body(req, limit) {
    const parts=[]; let size=0;
    for await (const part of req) {
      size+=part.length; if (size>limit) throw Error('BODY_TOO_LARGE'); parts.push(part);
    }
    return Buffer.concat(parts);
  }
  const loginPage = '<!doctype html><html lang="sv"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Codex Status</title><body><h1>Codex Status</h1><form method="post" action="/login"><label>Parkopplingsnyckel <input name="key" type="password" required autocomplete="current-password"></label><button>Logga in</button></form></body></html>';
  return http.createServer(async (req,res)=>{
    try {
      // Serve must preserve the configured HTTPS host. Never trust forwarded identity headers.
      if (req.headers.host !== url.host) return reply(res,403,'Fel värd.');
      const target = new URL(req.url, expectedOrigin);
      if (target.origin !== expectedOrigin || req.url.startsWith('//')) return reply(res,400,'Ogiltig adress.');
      if (req.method === 'POST' && req.headers.origin !== expectedOrigin) return reply(res,403,'Ogiltigt ursprung.');
      if (target.pathname === '/login' && req.method === 'POST') {
        if (now()-windowStart >= 60000) { attempts=0; windowStart=now(); }
        if (++attempts>10) return reply(res,429,'För många försök.');
        const form = new URLSearchParams((await body(req,1024)).toString());
        if (!equal(form.get('key') || '',pairingKey)) return reply(res,403,'Fel nyckel.');
        const token=crypto.randomBytes(32).toString('hex');
        for (const [key,expires] of sessions) if (expires<=now()) sessions.delete(key);
        if (sessions.size>=100) return reply(res,429,'För många sessioner.');
        sessions.set(digest(token).toString('hex'),now()+SESSION_MS);
        return reply(res,303,'',undefined,{'set-cookie':COOKIE+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=28800',location:'/'});
      }
      if (!authenticated(req)) {
        if (req.method==='GET' && target.pathname==='/') return reply(res,200,loginPage,'text/html; charset=utf-8');
        return reply(res,401,'Inloggning krävs.');
      }
      if (target.pathname==='/logout' && req.method==='POST') {
        const cookie=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(COOKIE+'='));
        if(cookie) sessions.delete(digest(cookie.slice(COOKIE.length+1)).toString('hex'));
        return reply(res,303,'',undefined,{'set-cookie':COOKIE+'=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0',location:'/'});
      }
      let payload;
      if (req.method==='POST' && target.pathname==='/api/client' && !target.search) {
        payload=await body(req,8*1024*1024);
        let action; try { action=JSON.parse(payload.toString()).action; } catch { return reply(res,400,'Ogiltig begäran.'); }
        if (!CLIENT_ACTIONS.has(action)) return reply(res,403,'Åtgärden är inte tillåten.');
      } else if (req.method!=='GET' || !GET_PATHS.has(target.pathname) ||
          (target.search && !['/api/worktrees'].includes(target.pathname))) return reply(res,403,'Åtgärden är inte tillåten.');
      const headers = { host:'127.0.0.1:'+upstreamPort };
      for (const name of ['accept','content-type','x-codex-center-token']) if (req.headers[name]) headers[name]=req.headers[name];
      if (req.method==='POST') { headers.origin='http://127.0.0.1:'+upstreamPort; headers['content-length']=payload.length; }
      const proxy=http.request({host:'127.0.0.1',port:upstreamPort,path:target.pathname+target.search,
        method:req.method,headers}, upstream=>{
        const safe={};
        for (const name of ['content-type','content-length','cache-control']) if (upstream.headers[name]) safe[name]=upstream.headers[name];
        safe['x-content-type-options']='nosniff'; safe['referrer-policy']='same-origin'; safe['x-frame-options']='DENY';
        safe['content-security-policy']="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
        res.writeHead(upstream.statusCode,safe); upstream.pipe(res);
      });
      proxy.on('error',()=>{ if(!res.headersSent) reply(res,503,'Klienttjänsten är inte tillgänglig.'); else res.destroy(); });
      res.on('close',()=>proxy.destroy());
      proxy.end(payload);
    } catch { if(!res.headersSent) reply(res,400,'Ogiltig begäran.'); else res.destroy(); }
  });
}
module.exports = { createMobileGateway, CLIENT_ACTIONS };
