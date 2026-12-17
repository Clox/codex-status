'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { locations, readRegistry, runningInstances, instanceNamespaces, openInstance } = require('./codex-instances');
const { defaultStorePath, readStore } = require('./codex-center-store');
const { projectWorktrees, projectBranches } = require('./codex-center-git');
const { readThreads } = require('./codex-center-threads');
const { readAccounts, switchInstanceAccount } = require('./codex-center-accounts');
const {
  addProject, registerWorktree, createTask, assignTaskWorktree, linkTaskThread,
  reserveWorktree, resumeTask, confirmReservation, flagReservationForReview,
  releaseReservation, setTaskStatus, recordIntegration, recordDeployment,
} = require('./codex-center');
const { readyTasks } = require('./codex-center-queue');
const { clientRequest } = require('./codex-client-bridge');

const SOURCE_WEB_DIR = path.join(__dirname, '..', 'web', 'codex-center');
const INSTALLED_WEB_DIR = path.join(os.homedir(), '.local', 'share', 'codex-status', 'control-center', 'web');
const WEB_DIR = process.env.CODEX_CENTER_WEB_DIR ||
  (fs.existsSync(SOURCE_WEB_DIR) ? SOURCE_WEB_DIR : INSTALLED_WEB_DIR);
const STATIC = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/entry.js', ['entry.js', 'text/javascript; charset=utf-8']],
  ['/mobile-client.js', ['mobile-client.js', 'text/javascript; charset=utf-8']],
  ['/mobile.css', ['mobile.css', 'text/css; charset=utf-8']],
  ['/client.js', ['client.js', 'text/javascript; charset=utf-8']],
  ['/release-ui.js', ['release-ui.js', 'text/javascript; charset=utf-8']],
  ['/browser-notifications.mjs', ['browser-notifications.mjs', 'text/javascript; charset=utf-8']],
  ['/project-navigation.mjs', ['project-navigation.mjs', 'text/javascript; charset=utf-8']],
  ['/dialogs.mjs', ['dialogs.mjs', 'text/javascript; charset=utf-8']],
  ['/composer-sync.mjs', ['composer-sync.mjs', 'text/javascript; charset=utf-8']],
  ['/navigation.css', ['navigation.css', 'text/css; charset=utf-8']],
  ['/workspace-layout.js', ['workspace-layout.js', 'text/javascript; charset=utf-8']],
  ['/client.css', ['client.css', 'text/css; charset=utf-8']],
  ['/operations.js', ['operations.js', 'text/javascript; charset=utf-8']],
  ['/operations.css', ['operations.css', 'text/css; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
]);

function safeInstanceSummary(loc) {
  try {
    const records = runningInstances(readRegistry(loc));
    return records.map(instance => ({ id: instance.instanceId, name: instance.displayName,
      enabled: instance.enabled,
      state: instance.verifiedRoots.length === 1 ? 'running' : instance.processCount > 0 ? 'unknown' : 'stopped',
      verifiedRootCount: instance.verifiedRoots.length, processCount: instance.processCount,
      source: 'profile-aware-process-scan' }));
  } catch (error) {
    return [{ id: 'registry', name: 'Instance registry', enabled: false, state: 'unknown',
      error: error.message || 'INSTANCE_SCAN_FAILED', source: 'profile-aware-process-scan' }];
  }
}

function buildSnapshot({ loc = locations(), storePath = defaultStorePath(), nowMs = Date.now(), secret = null, instanceSummary = null, threadView = null } = {}) {
  const store = readStore(storePath);
  const threads = threadView || readThreads({ loc, storePath, nowMs, limit: 1000 });
  const instances = instanceSummary || safeInstanceSummary(loc);
  const accountView = readAccounts({ loc, nowMs, secret });
  const attention = [];
  for (const thread of threads.threads) {
    if (['interrupted', 'failed', 'aborted'].includes(thread.activity.state)) {
      attention.push({ type: thread.activity.state, title: thread.title || 'Untitled thread',
        threadId: thread.id, instanceId: thread.instanceId, project: thread.project?.name || null,
        updatedAt: thread.lastActivityAt });
    }
  }
  for (const task of store.tasks) {
    if (['blocked', 'review'].includes(task.status)) attention.push({ type: task.status,
      title: task.title, taskId: task.id, project: store.projects.find(value => value.id === task.projectId)?.name || null,
      updatedAt: task.updatedAt });
  }
  return {
    generatedAt: new Date(nowMs).toISOString(),
    instances,
    accountView,
    observer: threads.instances,
    attention,
    counts: {
      instances: instances.length,
      runningInstances: instances.filter(value => value.state === 'running').length,
      threads: threads.threads.length,
      activeTurns: threads.threads.filter(value => value.activity.state === 'running').length,
      unknownThreadStates: threads.threads.filter(value => value.activity.state === 'unknown').length,
      unreadUnknown: threads.threads.filter(value => value.readState === 'unknown').length,
      projects: store.projects.length,
      registeredWorktrees: store.worktrees.length,
      tasks: store.tasks.length,
      activeReservations: store.reservations.filter(value => ['active', 'needs-review'].includes(value.status)).length,
      accounts: accountView.accounts.length,
    },
    readStateParity: threads.readStateParity,
    activityLimitations: 'Rollout-observatören visar pågående och avslutade körningar. Väntan på godkännande, modell och lässtatus är okänd utan verifierad Desktop-API.',
    errors: [],
  };
}

function send(response, status, value, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(value));
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', ...extraHeaders });
  response.end(body);
}

function readBody(request, maximum = 16 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', chunk => {
      size += chunk.length;
      if (size > maximum) { reject(new Error('REQUEST_TOO_LARGE')); request.destroy(); return; }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(new Error('REQUEST_JSON_INVALID')); }
    });
    request.on('error', reject);
  });
}

function sendStatic(response, pathname) {
  const item = STATIC.get(pathname);
  if (!item) return false;
  const filename = path.join(WEB_DIR, item[0]);
  let contents;
  try { contents = fs.readFileSync(filename); } catch { send(response, 503, { error: 'WEB_ASSETS_MISSING' }); return true; }
  response.writeHead(200, { 'Content-Type': item[1], 'Content-Length': contents.length,
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; connect-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
  response.end(contents);
  return true;
}

function observerSpec(instance, rootDir, loc, once = false) {
  const namespace = instanceNamespaces(instance);
  const eventPath = path.join(namespace.state, 'turn-events.json');
  const args = [path.join(rootDir, 'bin', 'codex-turn-observer')];
  if (once) args.push('--once');
  return { args, eventPath, env: { ...process.env, HOME: loc.home, CODEX_HOME: instance.codexHome,
    CODEX_EVENT_STATE: eventPath,
    CODEX_RESUME_STATE: path.join(namespace.state, 'manual-resume.json'),
    XDG_CACHE_HOME: loc.cacheHome,
    USAGE_CACHE: path.join(loc.cacheHome, 'codex-account-switcher', 'usage.json') } };
}

function observerFresh(eventPath) {
  let health = null;
  try { health = JSON.parse(fs.readFileSync(eventPath, 'utf8'))?.worker; } catch {}
  const heartbeat = Number(health?.heartbeatAtMs);
  return !health?.errorKind && Number.isFinite(heartbeat) && Date.now() - heartbeat < 15_000;
}

function runObserver(instance, rootDir, loc, spawnChild = spawn) {
  return new Promise(resolve => {
    const spec = observerSpec(instance, rootDir, loc, true);
    if (observerFresh(spec.eventPath)) {
      resolve({ instanceId: instance.instanceId, skipped: 'recent-heartbeat' });
      return;
    }
    if (!fs.existsSync(instance.codexHome)) { resolve({ instanceId: instance.instanceId, skipped: 'home-missing' }); return; }
    const child = spawnChild(process.execPath, spec.args, {
      env: spec.env,
      stdio: 'ignore',
    });
    const timer = setTimeout(() => { child.kill('SIGTERM'); resolve({ instanceId: instance.instanceId, error: 'OBSERVER_TIMEOUT' }); }, 3000);
    child.once('error', error => { clearTimeout(timer); resolve({ instanceId: instance.instanceId, error: error.code || 'OBSERVER_START_FAILED' }); });
    child.once('exit', code => { clearTimeout(timer); resolve({ instanceId: instance.instanceId,
      observed: code === 0, error: code === 0 ? null : `OBSERVER_EXIT_${code}` }); });
  });
}

function reconcileObserverProcesses({ children, loc = locations(), rootDir = path.resolve(__dirname, '..'), spawnChild = spawn } = {}) {
  let instances;
  try { instances = readRegistry(loc).instances; } catch (error) { return [{ error: error.message || 'INSTANCE_REGISTRY_INVALID' }]; }
  const wanted = new Set(instances.map(instance => instance.instanceId));
  for (const [instanceId, entry] of children) {
    if (wanted.has(instanceId)) continue;
    try { entry.child.kill('SIGTERM'); } catch {}
    children.delete(instanceId);
  }
  const results = [];
  for (const instance of instances) {
    const existing = children.get(instance.instanceId);
    if (existing && existing.child.exitCode == null && existing.child.signalCode == null) {
      results.push({ instanceId: instance.instanceId, running: true });
      continue;
    }
    if (existing) children.delete(instance.instanceId);
    const spec = observerSpec(instance, rootDir, loc, false);
    if (observerFresh(spec.eventPath)) {
      results.push({ instanceId: instance.instanceId, skipped: 'recent-heartbeat' });
      continue;
    }
    if (!fs.existsSync(instance.codexHome)) {
      results.push({ instanceId: instance.instanceId, skipped: 'home-missing' });
      continue;
    }
    const child = spawnChild(process.execPath, spec.args, { env: spec.env, stdio: 'ignore' });
    const entry = { child, instanceId: instance.instanceId, startedAt: Date.now() };
    children.set(instance.instanceId, entry);
    child.once('error', () => { if (children.get(instance.instanceId) === entry) children.delete(instance.instanceId); });
    child.once('exit', () => { if (children.get(instance.instanceId) === entry) children.delete(instance.instanceId); });
    results.push({ instanceId: instance.instanceId, started: true });
  }
  return results;
}

async function observeRegisteredInstances({ loc = locations(), rootDir = path.resolve(__dirname, '..'), concurrency = 4 } = {}) {
  let instances;
  try { instances = readRegistry(loc).instances; } catch (error) { return [{ error: error.message || 'INSTANCE_REGISTRY_INVALID' }]; }
  const queue = [...instances];
  const results = [];
  async function worker() {
    while (queue.length) results.push(await runObserver(queue.shift(), rootDir, loc));
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  return results;
}

function parseResource(pathname, prefix) {
  if (!pathname.startsWith(prefix)) return null;
  const value = pathname.slice(prefix.length);
  if (!/^[A-Za-z0-9._:-]{1,220}$/.test(value)) return null;
  return value;
}

function createCenterServer({ port = 8766, readOnly = false, observe = false, sourceReadOnly = false,
  loc = locations(), storePath = defaultStorePath(), rootDir = path.resolve(__dirname, '..'),
  snapshotReader = buildSnapshot, opener = openInstance, discoverProjects = null, operations = null } = {}) {
  const token = crypto.randomBytes(24).toString('base64url');
  const clients = new Set();
  const observerChildren = new Map();
  let currentSnapshot = null;
  let refreshTimer = null;
  let observerTimer = null;
  let refreshInProgress = false;
  let server;
  const worktreeCache = new Map();
  if (sourceReadOnly) observe = false;

  const updateSnapshot = () => {
    if (refreshInProgress) return;
    refreshInProgress = true;
    try { currentSnapshot = snapshotReader({ loc, storePath, secret: token }); }
    catch (error) { currentSnapshot = { error: error.message || 'CENTER_READ_FAILED', generatedAt: new Date().toISOString() }; }
    finally { refreshInProgress = false; }
    const payload = `event: snapshot\ndata: ${JSON.stringify(currentSnapshot)}\n\n`;
    for (const client of clients) { try { client.write(payload); } catch { clients.delete(client); } }
  };

  const requestHandler = async (request, response) => {
    const port = server.address().port;
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host))
      return send(response, 403, { error: 'HOST_NOT_ALLOWED' });
    const url = new URL(request.url, 'http://127.0.0.1');
    const origin = request.headers.origin;
    if (origin && origin !== `http://127.0.0.1:${server.address().port}` &&
        origin !== `http://localhost:${server.address().port}`) return send(response, 403, { error: 'ORIGIN_NOT_ALLOWED' });
    if (request.method === 'GET' && sendStatic(response, url.pathname)) return;
    if (request.method === 'GET' && url.pathname === '/api/bootstrap') {
      return send(response, 200, { token, readOnly, sourceReadOnly, generatedAt: new Date().toISOString(),
        mode: sourceReadOnly ? 'DEV · verkliga källor skrivskyddade · inga nya observatörer' :
          observe ? 'background-observer-enabled' : 'read-only-observer-mode' });
    }
    if (request.method === 'GET' && url.pathname === '/api/overview') {
      return send(response, 200, currentSnapshot || buildSnapshot({ loc, storePath }));
    }
    if (request.method === 'GET' && url.pathname === '/api/operations' && operations) {
      return send(response, 200, operations.view());
    }
    if (request.method === 'GET' && url.pathname === '/api/operations/tray' && operations) {
      return send(response, 200, operations.tray());
    }
    if (request.method === 'GET' && url.pathname === '/api/threads') {
      return send(response, 200, readThreads({ loc, storePath }));
    }
    if (request.method === 'GET' && url.pathname === '/api/accounts') {
      return send(response, 200, readAccounts({ loc, secret: token }));
    }
    if (request.method === 'GET' && url.pathname === '/api/projects') {
      return send(response, 200, readStore(storePath).projects);
    }
    if (request.method === 'GET' && url.pathname === '/api/tasks') {
      const store = readStore(storePath);
      return send(response, 200, { tasks: store.tasks, reservations: store.reservations,
        projects: store.projects, worktrees: store.worktrees });
    }
    if (request.method === 'GET' && url.pathname === '/api/queue') {
      const store = readStore(storePath);
      return send(response, 200, readyTasks(store.tasks, store.reservations));
    }
    if (request.method === 'GET' && url.pathname === '/api/worktrees') {
      const projectId = url.searchParams.get('project');
      const includeDiskUsage = url.searchParams.get('disk') === '1';
      if (sourceReadOnly && !projectId) return send(response, 200, { worktrees: [], errors: [], generatedAt: new Date().toISOString() });
      const key = `${projectId || ''}:${includeDiskUsage}`;
      const cached = worktreeCache.get(key);
      if (sourceReadOnly && cached && Date.now() - cached.at < 60_000) return send(response, 200, cached.value);
      const value = projectWorktrees({ filename: storePath, includeDiskUsage, projectId });
      if (sourceReadOnly && projectId) value.branchView = projectBranches(projectId, storePath);
      if (sourceReadOnly) worktreeCache.set(key, { at: Date.now(), value });
      return send(response, 200, value);
    }
    if (request.method === 'GET' && url.pathname === '/api/events') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      response.write(`event: snapshot\ndata: ${JSON.stringify(currentSnapshot || {})}\n\n`);
      clients.add(response);
      request.on('close', () => clients.delete(response));
      return;
    }
    if (!request.url.startsWith('/api/')) return send(response, 404, { error: 'NOT_FOUND' });
    if (request.method !== 'POST') return send(response, 405, { error: 'METHOD_NOT_ALLOWED' });
    if (readOnly) return send(response, 403, { error: 'CENTER_READ_ONLY' });
    if (request.headers['x-codex-center-token'] !== token) return send(response, 403, { error: 'CENTER_TOKEN_INVALID' });
    if (url.pathname === '/api/mobile-pairing') {
      const host = request.headers.host;
      if (!sourceReadOnly || !['127.0.0.1:' + server.address().port, 'localhost:' + server.address().port].includes(host))
        return send(response, 403, { error: 'LOCAL_DESKTOP_REQUIRED' });
      try {
        const body = await readBody(request, 2048);
        const result = await require('./codex-mobile-pairing').pairingAdminRequest(
          path.join(path.dirname(storePath), 'mobile'), body);
        return send(response, 200, result);
      } catch (error) { return send(response, 400, { error: error.message }); }
    }
    if (url.pathname === '/api/client') {
      const host = request.headers.host;
      if (!sourceReadOnly || ![`127.0.0.1:${server.address().port}`, `localhost:${server.address().port}`].includes(host))
        return send(response, 403, { error: 'CLIENT_HOST_INVALID' });
      try { return send(response, 200, await clientRequest(storePath, await readBody(request, 8 * 1024 * 1024))); }
      catch (error) { return send(response, 400, { error: error.message }); }
    }
    if (sourceReadOnly) {
      // Only local DEV metadata may change. Never dispatch Desktop or account actions.
      const localRoute = /^\/api\/(?:operations\/action|dev\/discover|projects|worktrees\/register|tasks|integrations|deployments|tasks\/[^/]+\/(?:status|link-thread|assign-worktree|resume)|worktrees\/[^/]+\/reserve|reservations\/[^/]+\/(?:check-in|review|release))$/;
      if (!localRoute.test(url.pathname)) return send(response, 403, { error: 'DEV_SOURCE_READ_ONLY' });
    }
    try {
      const body = await readBody(request);
      if (url.pathname === '/api/operations/action' && operations) return send(response, 200, operations.action(body));
      if (sourceReadOnly && url.pathname === '/api/dev/discover' && discoverProjects) {
        worktreeCache.clear();
        return send(response, 200, discoverProjects());
      }
      if (url.pathname === '/api/projects') {
        return send(response, 201, addProject({ ...body }, storePath));
      }
      if (url.pathname === '/api/worktrees/register') {
        return send(response, 201, registerWorktree({ ...body }, storePath));
      }
      if (url.pathname === '/api/tasks') {
        return send(response, 201, createTask({ ...body }, storePath));
      }
      if (url.pathname === '/api/integrations') return send(response, 201, recordIntegration({ ...body }, storePath));
      if (url.pathname === '/api/deployments') return send(response, 201, recordDeployment({ ...body }, storePath));
      const taskStatusMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/status$/);
      if (taskStatusMatch) return send(response, 200, setTaskStatus(decodeURIComponent(taskStatusMatch[1]), body.status,
        { confirmation: body.confirmation, reason: body.reason, actor: body.actor || 'local-user' }, storePath));
      if (url.pathname === '/api/accounts/switch') {
        return send(response, 200, switchInstanceAccount({ instanceId: body.instanceId,
          accountRef: body.accountRef, secret: token, loc }));
      }
      const linkMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/link-thread$/);
      if (linkMatch) return send(response, 200, linkTaskThread(decodeURIComponent(linkMatch[1]), body.threadId, storePath));
      const assignMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/assign-worktree$/);
      if (assignMatch) return send(response, 200, assignTaskWorktree(decodeURIComponent(assignMatch[1]), body.worktreeId, storePath));
      const reserveMatch = url.pathname.match(/^\/api\/worktrees\/([^/]+)\/reserve$/);
      if (reserveMatch && sourceReadOnly) require('./codex-center-operations').guardReservation(storePath, decodeURIComponent(reserveMatch[1]));
      if (reserveMatch) return send(response, 201, reserveWorktree({ ...body, worktreeId: decodeURIComponent(reserveMatch[1]) }, storePath));
      const resumeMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/resume$/);
      if (resumeMatch && sourceReadOnly) {
        const store = require('./codex-center-store').readStore(storePath);
        const task = store.tasks.find(item => item.id === decodeURIComponent(resumeMatch[1]));
        if (!task?.worktreeId) throw new Error('TASK_HAS_NO_REGISTERED_WORKTREE');
        require('./codex-center-operations').guardReservation(storePath, task.worktreeId);
      }
      if (resumeMatch) return send(response, 200, resumeTask(decodeURIComponent(resumeMatch[1]), body.owner || {}, storePath));
      const checkinMatch = url.pathname.match(/^\/api\/reservations\/([^/]+)\/check-in$/);
      if (checkinMatch) return send(response, 200, confirmReservation(decodeURIComponent(checkinMatch[1]), storePath));
      const reviewMatch = url.pathname.match(/^\/api\/reservations\/([^/]+)\/review$/);
      if (reviewMatch) return send(response, 200, flagReservationForReview(decodeURIComponent(reviewMatch[1]), body.reason, storePath));
      const releaseMatch = url.pathname.match(/^\/api\/reservations\/([^/]+)\/release$/);
      if (releaseMatch) return send(response, 200, releaseReservation(decodeURIComponent(releaseMatch[1]), body.confirmation,
        body.releasedBy || 'local-user', storePath));
      const openInstanceMatch = url.pathname.match(/^\/api\/instances\/([a-z0-9-]+)\/open$/);
      if (openInstanceMatch) return send(response, 200, await opener(openInstanceMatch[1], loc));
      const openThreadMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/open$/);
      if (openThreadMatch) return send(response, 409, { error: 'THREAD_ROUTE_UNVERIFIED',
        message: 'Desktop deep-link routing across registered profiles has not been verified.' });
      return send(response, 404, { error: 'NOT_FOUND' });
    } catch (error) {
      const message = error.message || 'CENTER_ACTION_FAILED';
      const status = /NOT_FOUND|INVALID|REQUIRED|MISSING|MISMATCH|ALREADY|RESERVED|BUSY|NEWER|NOT_ACTIVE|CONFIRMATION|NOT_RESUMABLE|CANCELLED|PROJECT_|WORKTREE_|TASK_/.test(message) ? 409 : 400;
      return send(response, status, { error: message.split(':')[0] });
    }
  };

  server = http.createServer((request, response) => {
    Promise.resolve(requestHandler(request, response)).catch(error => {
      if (!response.headersSent) send(response, 500, { error: error.message || 'CENTER_REQUEST_FAILED' });
      else response.destroy();
    });
  });
  server.on('connection', socket => socket.setNoDelay(true));
  server.on('clientError', (_error, socket) => socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'));

  return {
    token,
    server,
    async listen() {
      updateSnapshot();
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
      });
      refreshTimer = setInterval(updateSnapshot, sourceReadOnly ? 30_000 : 5000);
      refreshTimer.unref?.();
      if (observe) {
        reconcileObserverProcesses({ children: observerChildren, loc, rootDir });
        observerTimer = setInterval(() => { reconcileObserverProcesses({ children: observerChildren, loc, rootDir }); }, 5000);
        observerTimer.unref?.();
      }
      return `http://127.0.0.1:${server.address().port}/`;
    },
    async close() {
      clearInterval(refreshTimer);
      clearInterval(observerTimer);
      for (const client of clients) { try { client.end(); } catch {} }
      clients.clear();
      for (const entry of observerChildren.values()) { try { entry.child.kill('SIGTERM'); } catch {} }
      observerChildren.clear();
      await new Promise(resolve => server.close(() => resolve()));
    },
  };
}

module.exports = { WEB_DIR, buildSnapshot, safeInstanceSummary, observerSpec, observerFresh,
  observeRegisteredInstances, reconcileObserverProcesses, createCenterServer };
