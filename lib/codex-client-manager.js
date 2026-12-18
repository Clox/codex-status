'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { historyPage, itemPage } = require('./codex-client-history');
const { AppServer } = require('./codex-app-server');
const { readStore } = require('./codex-center-store');
const { guardReservation, preferences } = require('./codex-center-operations');
const { rankAccounts } = require('./codex-account-ranking');
const { coordinateWork, registerWorktree } = require('./codex-center');
const { execFile, execFileSync, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
const os = require('node:os');
const { locations, readRegistry } = require('./codex-instances');
const { inboxItems, preparedInboxReleases } = require('./codex-client-inbox');
const releases = require('./codex-client-release');
const handoffs = require('./codex-client-handoffs');
const { ComposerStore, attachmentInput, draftValue, preferenceValues } = require('./codex-client-composer');
const legacyHistory = require('./codex-legacy-history');
const releaseActivation = require('./codex-release-activation');
const { readProjectFile, readProjectArtifact, reviewProjectDiff } = require('./codex-client-files');

function legacyCredentialPaths() {
  const loc = locations();
  const homes = new Set([path.join(os.homedir(), '.codex')]);
  for (const instance of readRegistry(loc).instances) homes.add(instance.codexHome);
  return [...homes].flatMap(home => [path.join(home, 'auth.json'), path.join(home, 'accounts')])
    .concat(path.join(loc.dataHome, 'codex-status', 'account-pool'));
}

const idPattern = /^[a-zA-Z0-9_-]{1,100}$/;
function id(value) {
  if (typeof value !== 'string' || !idPattern.test(value)) throw Error('INVALID_ID');
  return value;
}
function text(value, max = 100000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw Error('INVALID_TEXT');
  return value.trim();
}
function atomic(file, value) {
  const temp = file + '.' + crypto.randomUUID();
  let fd;
  try {
    fd = fs.openSync(temp, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(value)); fs.fsyncSync(fd); fs.closeSync(fd); fd = null;
    fs.renameSync(temp, file);
    const dir = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  } finally {
    if (fd != null) fs.closeSync(fd);
    try { fs.unlinkSync(temp); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
}
async function listModels(server) {
  const data = [], seen = new Set();
  let cursor;
  do {
    const page = await server.request('model/list', { limit: 100, ...(cursor ? { cursor } : {}) });
    if (!Array.isArray(page?.data)) throw Error('MODEL_INFO_UNAVAILABLE');
    data.push(...page.data);
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) throw Error('MODEL_INFO_UNAVAILABLE');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return { data, nextCursor: null };
}
async function validateSelection(server, body) {
  if (body.mode && !['default', 'plan'].includes(body.mode)) throw Error('INVALID_MODE');
  if (!body.model && !body.effort && (!body.mode || body.mode === 'default')) return;
  const { data } = await listModels(server);
  const model = data.find(m => !m.hidden && (body.model ? m.model === body.model : m.isDefault));
  if (!model) throw Error('MODEL_UNAVAILABLE');
  if (body.effort && !model.supportedReasoningEfforts?.some(e => e.reasoningEffort === body.effort))
    throw Error('EFFORT_UNAVAILABLE');
  if (body.mode && body.mode !== 'default') {
    const modes = await server.request('collaborationMode/list');
    if (!modes?.data?.some(m => m.mode === body.mode)) throw Error('MODE_UNAVAILABLE');
  }
  return model;
}
const QUEUE_DISPATCH = Symbol('queue-dispatch');
const quotaErrors = new Set(['usageLimitExceeded', 'rateLimitExceeded', 'sessionBudgetExceeded',
  'apiKeySpendLimitExceeded', 'projectSpendLimitExceeded', 'organizationSpendLimitExceeded']);
function isQuotaError(error) { return quotaErrors.has(error?.codexErrorInfo); }

class ClientManager {
  constructor({ root, storePath, binary = 'codex', releaseBase = process.env.CODEX_STATUS_DEV_BASE || null,
    legacyReader = legacyHistory.runWorker,
    serverFactory = (binary, env, home) => new AppServer(binary, env, home, {
    accountsDir: path.dirname(home), home, legacyPaths: legacyCredentialPaths()
  }, { userQuestions: true, experimentalApi: true }) }) {
    this.root = root;
    this.storePath = storePath;
    this.binary = binary;
    this.releaseBase = releaseBase;
    this.factory = serverFactory;
    this.legacyReader = legacyReader;
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    fs.chmodSync(root, 0o700);
    this.file = path.join(root, 'state.json');
    this.composer = new ComposerStore(root);
    this.state = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file)) :
      { version: 1, accounts: [], threads: {}, requests: {}, audit: [] };
    if (this.state.version !== 1) throw Error('CLIENT_STATE_VERSION_UNSUPPORTED');
    this.state.requestJournal ||= [];
    this.state.queues ||= {};
    this.state.inboxAck ||= {};
    let recovered = false;
    for (const entry of this.state.requestJournal) {
      if (['pending', 'responding'].includes(entry.state)) {
        entry.state = entry.state === 'responding' ? 'uncertain' : 'expired';
        entry.endedAt = Date.now(); recovered = true;
      }
    }
    for (const [key, state] of Object.entries(this.state.requests)) {
      if (state !== 'pending') continue;
      this.state.requests[key] = 'uncertain';
      const meta = this.state.threads[key.split(':')[0]];
      if (meta) meta.lastStatus = 'unknown';
      recovered = true;
    }
    for (const [threadId, meta] of Object.entries(this.state.threads)) {
      if (meta.lastStatus === 'running') { meta.lastStatus = 'unknown'; recovered = true; }
      const queue = this.state.queues[threadId];
      if (!queue) continue;
      let queueRecovered = false;
      for (const item of queue.items) {
        if (item.state === 'sending') { item.state = 'uncertain'; recovered = queueRecovered = true; }
        if (item.state === 'queued') { item.state = 'paused'; recovered = queueRecovered = true; }
      }
      if (queueRecovered) queue.revision = crypto.randomUUID();
    }
    if (recovered) this.save();
    this.maintenance = false;
    this.inflight = 0;
    this.servers = new Map();
    this.starting = new Map();
    this.pending = new Map();
    this.logins = new Map();
    this.busy = new Set();
    this.queueRuns = new Set();
    this.turns = new Map();
    this.loaded = new Set();
    this.status = new Map();
    for (const [key, meta] of Object.entries(this.state.threads))
      this.status.set(key, meta.lastStatus === 'running' ? 'unknown' : meta.lastStatus || 'ready');
    this.completed = new Set();
    this.live = new Map();
    this.usage = new Map();
    this.activity = new Map();
    this.startedAt = new Map();
    this.events = [];
    this.sequence = 0;
    this.epoch = crypto.randomUUID();
  }
  save() { atomic(this.file, this.state); }
  journalEnd(key, state) {
    const entry = this.state.requestJournal.find(e => e.key === key);
    if (entry) { entry.state = state; entry.endedAt = Date.now(); }
  }
  queueChanged(accountId, threadId) { this.emitEvent(accountId, 'client/queue', { threadId }); }
  guardQueueAttachments(next, replacing) {
    let bytes = Buffer.byteLength(JSON.stringify(next));
    for (const queue of Object.values(this.state.queues)) for (const item of queue.items) {
      if (item === replacing || item.state === 'sent') continue;
      bytes += Buffer.byteLength(JSON.stringify({images:item.images || [], files:item.files || []}));
    }
    if (bytes > 24 * 1024 * 1024) throw Error('QUEUE_ATTACHMENTS_FULL');
  }
  accountIssue(accountId, code) {
    this.state.accountIssues ||= {};
    const old = this.state.accountIssues[accountId];
    if (old?.code === code || (!old && !code)) return;
    if (code) this.state.accountIssues[accountId] = { code, at: Date.now() };
    else delete this.state.accountIssues[accountId];
    this.save(); this.emitEvent(accountId, 'client/inbox', {});
  }
  pauseQueue(accountId, threadId) {
    const queue = this.state.queues[threadId];
    if (!queue) return;
    let changed = false;
    for (const item of queue.items) if (item.state === 'queued') { item.state = 'paused'; changed = true; }
    if (changed) { queue.revision = crypto.randomUUID(); this.save(); this.queueChanged(accountId, threadId); }
  }
  async runQueue(accountId, threadId, automatic = false) {
    if (this.maintenance) throw Error('CLIENT_MAINTENANCE');
    if (this.queueRuns.has(threadId)) throw Error('THREAD_BUSY');
    const queue = this.state.queues[threadId];
    if (!queue || this.turns.has(threadId) || this.busy.has(threadId) ||
        this.status.get(threadId) === 'unknown') throw Error('TURN_STATE_REQUIRES_REVIEW');
    const item = queue.items.find(i => i.state !== 'sent');
    if (!item) return;
    if (!['queued', 'paused'].includes(item.state)) throw Error('QUEUE_REVIEW_REQUIRED');
    if (automatic && item.state !== 'queued') return;
    this.queueRuns.add(threadId);
    if (!automatic) for (const i of queue.items) if (i.state === 'paused') i.state = 'queued';
    item.state = 'sending'; item.requestId ||= crypto.randomUUID();
    queue.revision = crypto.randomUUID(); this.save(); this.queueChanged(accountId, threadId);
    try {
      await this.dispatch({ action: 'send', accountId, threadId, text: item.text, model: item.model,
        effort: item.effort, mode: item.mode, images:item.images, files:item.files,
        requestId: item.requestId, [QUEUE_DISPATCH]: true });
      item.state = 'sent'; item.sentAt = Date.now();
      delete item.images; delete item.files;
    } catch (error) {
      const outcome = this.state.requests[threadId + ':' + item.requestId];
      item.state = !outcome || outcome === 'rejected' ? 'paused' : 'uncertain';
      if (item.state === 'paused') item.requestId = null;
      for (const i of queue.items) if (i.state === 'queued') i.state = 'paused';
    } finally {
      this.queueRuns.delete(threadId); queue.revision = crypto.randomUUID();
      this.save(); this.queueChanged(accountId, threadId);
    }
  }
  scheduleQueue(accountId, threadId, turnId, attempts = 0) {
    setTimeout(() => {
      const meta = this.state.threads[threadId];
      if (!meta || meta.accountId !== accountId || meta.lastCompletedTurnId !== turnId ||
          this.status.get(threadId) !== 'completed' || this.turns.has(threadId)) return;
      if (this.busy.has(threadId) || this.queueRuns.has(threadId)) {
        if (attempts < 40) this.scheduleQueue(accountId, threadId, turnId, attempts + 1);
        else this.pauseQueue(accountId, threadId);
        return;
      }
      void this.runQueue(accountId, threadId, true).catch(() => this.pauseQueue(accountId, threadId));
    }, attempts ? 100 : 0).unref();
  }
  audit(action, fields = {}) {
    this.state.audit.push({ at: new Date().toISOString(), action, ...fields });
    this.state.audit = this.state.audit.slice(-500);
    this.save();
  }
  emitEvent(accountId, method, params) {
    this.events.push({ sequence: ++this.sequence, accountId, method, params });
    if (this.events.length > 2000) this.events.shift();
  }
  account(accountId) {
    const account = this.state.accounts.find(a => a.id === id(accountId));
    if (!account) throw Error('ACCOUNT_NOT_FOUND');
    return account;
  }
  async server(accountId) {
    const account = this.account(accountId);
    if (this.servers.has(accountId)) return this.servers.get(accountId);
    if (this.starting.has(accountId)) return this.starting.get(accountId);
    const start = (async () => {
      const home = path.join(this.root, 'accounts', account.id);
      fs.mkdirSync(path.join(home, 'codex'), { recursive: true, mode: 0o700 });
      const env = {
        PATH: '/usr/local/bin:/usr/bin:/bin',
        HOME: home, CODEX_HOME: path.join(home, 'codex'),
        XDG_CONFIG_HOME: path.join(home, 'config'), XDG_CACHE_HOME: path.join(home, 'cache'),
        XDG_DATA_HOME: path.join(home, 'data'), LANG: 'C.UTF-8',
      };
      const server = this.factory(this.binary, env, home);
      server.on('notification', ({ method, params = {} }) => {
        if (params.threadId && this.state.threads[params.threadId] &&
            this.state.threads[params.threadId].accountId !== accountId) return;
        const currentTurn = this.turns.get(params.threadId);
        if ((method === 'error' && !params.willRetry && (!currentTurn || currentTurn === params.turnId) && isQuotaError(params.error)) ||
            (method === 'turn/completed' && (!currentTurn || currentTurn === params.turn?.id) && isQuotaError(params.turn?.error)))
          this.accountIssue(accountId, 'QUOTA_LIMIT');
        if (method === 'thread/settings/updated' && this.state.threads[params.threadId]) {
          const t = params.threadSettings || {}, meta = this.state.threads[params.threadId];
          meta.appliedSettings = {model:t.model, effort:t.effort ?? null, mode:t.collaborationMode?.mode,
            sandbox:t.sandboxPolicy?.type, approvalPolicy:t.approvalPolicy};
          this.save();
        }
        if (method === 'thread/tokenUsage/updated' && params.threadId) this.usage.set(params.threadId, params.tokenUsage);
        if (params.threadId && ['turn/started','turn/completed','item/started','item/completed',
          'turn/plan/updated','turn/diff/updated'].includes(method)) {
          if (method === 'turn/started' || method === 'turn/completed' || method === 'item/started') {
            this.activity.set(params.threadId, {method, itemType:params.item?.type || null,
              command:params.item?.command || null, itemId:params.item?.id || null, observedAt:Date.now()});
          } else if (method === 'item/completed' && this.activity.get(params.threadId)?.itemId === params.item?.id) {
            this.activity.set(params.threadId, {method, observedAt:Date.now()});
            if (this.status.get(params.threadId) === 'tool') this.status.set(params.threadId, 'running');
          }
        }
        if (params.threadId && (method.startsWith('item/') || ['turn/diff/updated', 'turn/plan/updated'].includes(method))) {
          let map = this.live.get(params.threadId);
          if (!map) { map = new Map(); this.live.set(params.threadId, map); }
          if (params.item?.id) map.set(params.item.id, { ...map.get(params.item.id), ...params.item });
          if (method === 'item/plan/delta' && params.itemId) {
            const item = map.get(params.itemId) || {id:params.itemId, type:'plan', text:''};
            map.set(params.itemId, {...item, text:(item.text + (params.delta || '')).slice(-2000000)});
          }
          if (method === 'item/agentMessage/delta' && params.itemId) {
            const item = map.get(params.itemId) || { id: params.itemId, type: 'agentMessage', text: '' };
            map.set(params.itemId, { ...item, text: (item.text + (params.delta || '')).slice(-1000000) });
          }
          if (['item/commandExecution/outputDelta', 'item/fileChange/outputDelta'].includes(method) && params.itemId) {
            const item = map.get(params.itemId) || { id: params.itemId, type: method.includes('commandExecution') ? 'commandExecution' : 'fileChange' };
            map.set(params.itemId, { ...item, aggregatedOutput: ((item.aggregatedOutput || '') + (params.delta || '')).slice(-200000) });
          }
          if (method === 'turn/diff/updated') {
            const key = 'diff:' + params.turnId;
            map.set(key, { id: key, type: 'turnDiff', text: String(params.diff || '').slice(-500000) });
          }
          if (method === 'turn/plan/updated') {
            const key = 'plan:' + params.turnId;
            map.set(key, { id: key, type: 'turnPlan', plan: params.plan, explanation: params.explanation });
          }
          if (map.size > 1000) map.delete(map.keys().next().value);
          if (this.live.size > 100) this.live.delete(this.live.keys().next().value);
        }
        if (method === 'turn/started' && params.threadId && params.turn?.id) {
          this.turns.set(params.threadId, params.turn.id);
          this.startedAt.set(params.threadId, Date.now());
          this.status.set(params.threadId, 'running');
          if (this.state.threads[params.threadId]) {
            const meta = this.state.threads[params.threadId];
            meta.lastStatus = 'running'; meta.lastTurnId = params.turn.id; this.save();
          }
        }
        if (method === 'item/started' && params.threadId &&
          ['commandExecution', 'fileChange', 'mcpToolCall', 'dynamicToolCall', 'webSearch',
            'collabAgentToolCall', 'imageView', 'imageGeneration'].includes(params.item?.type))
          this.status.set(params.threadId, 'tool');
        if (method === 'item/started' && params.threadId && params.item?.type === 'agentMessage')
          this.status.set(params.threadId, 'running');
        if (method === 'turn/completed' && params.threadId) {
          // A delayed completion must never clear a newer turn.
          if (this.turns.has(params.threadId) && params.turn?.id && this.turns.get(params.threadId) !== params.turn.id) return;
          for (const [key, request] of this.pending)
            if (request.accountId === accountId && request.params?.threadId === params.threadId &&
                (!params.turn?.id || request.params?.turnId === params.turn.id)) {
              this.pending.delete(key); this.journalEnd(key, 'expired');
            }
          this.turns.delete(params.threadId);
          this.startedAt.delete(params.threadId);
          const meta = this.state.threads[params.threadId];
          const finalStatus = params.turn?.status === 'failed' && isQuotaError(params.turn?.error) ? 'limited' :
            ['completed', 'failed', 'interrupted'].includes(params.turn?.status) ? params.turn.status : 'unknown';
          this.status.set(params.threadId, finalStatus);
          if (['failed', 'interrupted'].includes(finalStatus)) {
            const prefs = preferences(path.join(path.dirname(this.storePath), 'operations.json'));
            if (prefs.notifications && prefs.notificationTypes.includes(finalStatus)) {
              const notification = spawn('notify-send', ['Tenki DEV',
                finalStatus === 'failed' ? 'En Codex-körning misslyckades.' : 'En Codex-körning avbröts.'],
                { stdio: 'ignore' });
              notification.on('error', () => {}); notification.unref();
            }
          }
          if (meta) {
            meta.lastStatus = finalStatus;
            meta.completedAt = Date.now(); meta.lastCompletedTurnId = params.turn?.id || null; this.save();
            if (finalStatus === 'completed' && params.turn?.id) this.scheduleQueue(accountId, params.threadId, params.turn.id);
            else this.pauseQueue(accountId, params.threadId);
            void server.request('thread/read', { threadId: params.threadId }).then(r => {
              if (r.thread?.name || r.thread?.preview) {
                meta.title = String(r.thread.name || r.thread.preview).slice(0, 100); this.save();
              }
            }).catch(() => {});
          }
          if (params.turn?.id) this.completed.add(params.turn.id);
          if (this.completed.size > 1000) this.completed.delete(this.completed.values().next().value);
        }
        if (method === 'serverRequest/resolved') {
          for (const [key, request] of this.pending)
            if (request.accountId === accountId && request.id === params.requestId) {
              this.pending.delete(key); this.journalEnd(key, 'expired');
              this.refreshWaitingStatus(request.params?.threadId); this.save();
            }
        }
        if (method === 'account/login/completed') this.logins.delete(accountId);
        if (method.startsWith('account/')) {
          // Login URLs are returned only to the requesting UI. Do not retain tokens or account payloads.
          this.emitEvent(accountId, method, method === 'account/login/completed' ? { success: params.success } : {});
        } else if (method.startsWith('item/') || method.startsWith('turn/') ||
                   method.startsWith('thread/') || method === 'error') {
          if (method === 'thread/settings/updated') {
            this.emitEvent(accountId, method, {threadId:params.threadId,
              threadSettings:this.state.threads[params.threadId]?.appliedSettings || null});
          } else this.emitEvent(accountId, method, params);
        }
      });
      server.on('request', message => {
        if (!['item/commandExecution/requestApproval', 'item/fileChange/requestApproval',
          'item/tool/requestUserInput'].includes(message.method)) {
          server.reject(message.id);
          return;
        }
        const meta = this.state.threads[message.params?.threadId];
        if (!meta || meta.accountId !== accountId || !message.params?.turnId ||
            (!this.turns.has(message.params.threadId) && !this.busy.has(message.params.threadId)) ||
            (this.turns.has(message.params.threadId) && this.turns.get(message.params.threadId) !== message.params.turnId)) {
          server.reject(message.id); return;
        }
        // Some server requests can arrive before the turn/start response.
        if (!this.turns.has(message.params.threadId)) this.turns.set(message.params.threadId, message.params.turnId);
        if ([...this.pending.values()].some(p => p.accountId === accountId && p.id === message.id)) return;
        const key = crypto.randomUUID();
        this.pending.set(key, { accountId, server, ...message });
        this.state.requestJournal.push({ key, accountId, threadId: message.params.threadId,
          turnId: message.params.turnId, method: message.method, state: 'pending', createdAt: Date.now(),
          questions: (Array.isArray(message.params.questions) ? message.params.questions : []).slice(0, 20).map(q => ({
            id: String(q.id).slice(0, 100), question: String(q.question || '').slice(0, 1000),
            options: (Array.isArray(q.options) ? q.options : []).slice(0, 20).map(o => String(o.label || '').slice(0, 200))
          })),
          summary: String(message.params.command || message.params.questions?.[0]?.question ||
            message.params.reason || 'Begäran från Codex').slice(0, 1000) });
        if (this.state.requestJournal.length > 500) {
          const index = this.state.requestJournal.findIndex(e => !['pending', 'responding'].includes(e.state));
          if (index >= 0) this.state.requestJournal.splice(index, 1);
        }
        this.save();
        this.refreshWaitingStatus(message.params.threadId);
        this.emitEvent(accountId, 'client/request', { key, method: message.method, ...message.params });
      });
      server.on('disconnected', () => {
        this.servers.delete(accountId);
        for (const [key, p] of this.pending) if (p.accountId === accountId) {
          this.pending.delete(key); this.journalEnd(key, 'expired');
        }
        for (const [threadId, meta] of Object.entries(this.state.threads)) {
          if (meta.accountId === accountId) this.loaded.delete(threadId);
          if (meta.accountId === accountId && this.turns.has(threadId)) {
            this.turns.delete(threadId); this.status.set(threadId, 'unknown');
            meta.lastStatus = 'unknown'; this.pauseQueue(accountId, threadId);
            this.emitEvent(accountId, 'client/disconnected', { threadId });
          }
        }
        this.save();
      });
      try { await server.initialize(); this.servers.set(accountId, server); return server; }
      catch (error) { server.close(); throw error; }
    })();
    this.starting.set(accountId, start);
    try { return await start; } finally { this.starting.delete(accountId); }
  }
  createClientWorktree(projectId, baseBranch, suffix) {
    const store = readStore(this.storePath);
    const project = store.projects.find(p => p.id === id(projectId));
    if (!project) throw Error('PROJECT_NOT_FOUND');
    if (!/^[a-f0-9-]{36}$/.test(suffix)) throw Error('INVALID_REQUEST');
    const parent = path.join(this.root, 'worktrees');
    fs.mkdirSync(parent, {recursive:true, mode:0o700});
    const target = path.join(parent, suffix), branch = 'codex/client-' + suffix;
    const base = baseBranch || project.developmentBranch || 'HEAD';
    if (typeof base !== 'string' || !/^[A-Za-z0-9._/-]{1,160}$/.test(base) ||
        base.startsWith('-') || base.includes('..')) throw Error('DEVELOPMENT_BRANCH_INVALID');
    const git = args => execFileSync('git', ['-c','core.hooksPath=/dev/null','-C',project.path,...args],
      {encoding:'utf8',timeout:60000,stdio:'pipe'}).trim();
    let commit;
    try {
      commit=git(['rev-parse','--verify','--end-of-options',
        (base==='HEAD' || base.startsWith('refs/') ? base : base.startsWith('origin/') ? 'refs/remotes/'+base : 'refs/heads/'+base)+'^{commit}']);
    } catch { throw Error('DEVELOPMENT_BRANCH_UNAVAILABLE'); }
    try {
      if (fs.existsSync(target)) {
        const actual=execFileSync('git',['-C',target,'symbolic-ref','--short','HEAD'],{encoding:'utf8',stdio:'pipe'}).trim();
        if (actual!==branch) throw Error('PLAN_WORKTREE_MISMATCH');
      } else {
        let existing=null;
        try { existing=git(['rev-parse','--verify','refs/heads/'+branch]); } catch {}
        if (existing && existing!==commit) throw Error('PLAN_WORKTREE_MISMATCH');
        git(existing ? ['worktree','add',target,branch] : ['worktree','add','-b',branch,target,commit]);
      }
    } catch (error) {
      if (error.message==='PLAN_WORKTREE_MISMATCH') throw error;
      throw Error('WORKTREE_CREATE_FAILED');
    }
    const tree=registerWorktree({projectId:project.id,path:target,baseBranch:base},this.storePath);
    this.audit('worktree.create', {worktreeId:tree.id});
    return tree;
  }
  projectPath(projectId, worktreeId, reservationId, writable = false, threadId = null) {
    const store = readStore(this.storePath);
    const project = store.projects.find(p => p.id === id(projectId));
    if (!project) throw Error('PROJECT_NOT_FOUND');
    const tree = worktreeId ? store.worktrees.find(w => w.id === id(worktreeId) && w.projectId === project.id) : null;
    if (worktreeId && !tree) throw Error('WORKTREE_NOT_FOUND');
    const target = fs.realpathSync(tree?.path || project.path);
    if (writable) {
      const reservation = store.reservations.find(r => r.id === id(reservationId) && r.worktreeId === tree?.id && r.status === 'active');
      if (!tree || !reservation || !threadId || reservation.owner?.threadId !== threadId ||
          reservation.owner?.instanceId !== 'client') throw Error('ACTIVE_RESERVATION_REQUIRED');
      guardReservation(this.storePath, tree.id);
    }
    return target;
  }
  requestIsCurrent(request) {
    const { threadId, turnId } = request.params || {};
    const meta = this.state.threads[threadId];
    return Boolean(meta && meta.accountId === request.accountId && turnId &&
      this.turns.get(threadId) === turnId && this.servers.get(request.accountId) === request.server);
  }
  refreshWaitingStatus(threadId) {
    if (!threadId) return;
    const pending = [...this.pending.values()].filter(p => p.params?.threadId === threadId && this.requestIsCurrent(p));
    if (pending.length) this.status.set(threadId, pending.some(p => p.method !== 'item/tool/requestUserInput') ?
      'waiting-approval' : 'waiting-input');
    else if (this.turns.has(threadId)) this.status.set(threadId, 'running');
  }
  threadMeta(threadId, accountId) {
    const meta = this.state.threads[id(threadId)];
    if (!meta || meta.accountId !== id(accountId)) throw Error('THREAD_NOT_OWNED');
    return meta;
  }
  async dispatch(body) {
    const action = body?.action;
    if (action === 'maintenance-lock') {
      if (this.inflight || this.starting.size || this.busy.size || this.queueRuns.size || this.turns.size ||
          this.pending.size || this.logins.size || [...this.status.values()].includes('unknown'))
        throw Error('CLIENT_NOT_QUIESCENT');
      this.maintenance = true;
      for (const [threadId, meta] of Object.entries(this.state.threads)) this.pauseQueue(meta.accountId, threadId);
      return { locked: true };
    }
    if (action === 'maintenance-unlock') { this.maintenance = false; return {}; }
    if (['overview', 'events'].includes(action)) return this.handle(body);
    if (this.maintenance) throw Error('CLIENT_MAINTENANCE');
    this.inflight++;
    try { return await this.handle(body); } finally { this.inflight--; }
  }
  async handle(body) {
    if (!body || typeof body !== 'object') throw Error('INVALID_REQUEST');
    const { action, accountId, threadId } = body;
    if (action === 'legacy/read')
      return this.legacyReader('read',body.instanceId,threadId, {cursor:body.cursor ?? null, limit:body.limit ?? 30});
    if (['composer/read','composer/write','composer/preferences/read','composer/preferences/write'].includes(action)) {
      const prefs = action.startsWith('composer/preferences/');
      const scope = prefs ? { projectId:body.projectId } : body.scope;
      if (!scope || typeof scope !== 'object' || Array.isArray(scope)) throw Error('INVALID_DRAFT_SCOPE');
      let key;
      if (!prefs && scope.threadId) {
        this.threadMeta(scope.threadId, scope.accountId);
        key = 'thread:' + scope.accountId + ':' + scope.threadId;
      } else {
        if (scope.accountId || scope.threadId) throw Error('INVALID_DRAFT_SCOPE');
        const projectId = scope.projectId ? id(scope.projectId) : null;
        if (projectId && !readStore(this.storePath).projects.some(p => p.id === projectId)) throw Error('PROJECT_NOT_FOUND');
        key = (prefs ? 'preferences:' : 'new:') + (projectId || '');
      }
      const fallback = prefs ? {revision:null, values:{}} : {revision:null, text:'', images:[], files:[]};
      if (action.endsWith('/read')) return this.composer.read(key, fallback);
      const value = prefs ? {values:preferenceValues(body.values)} : draftValue(body);
      return this.composer.write(key, body.revision, value, fallback);
    }
    if (action === 'overview') {
      if (body.threadId) {
        this.threadMeta(body.threadId, body.accountId);
        return {epoch:this.epoch, sequence:this.sequence,
          live:this.live.has(body.threadId) ? {[body.threadId]:[...this.live.get(body.threadId).values()]} : {}};
      }
      return { epoch: this.epoch, sequence: this.sequence,
        accounts: this.state.accounts.map(a => ({ id: a.id, name: a.name, connected: this.servers.has(a.id),
          running: [...this.turns.keys()].filter(t => this.state.threads[t]?.accountId === a.id).length })),
        preferredAccount: this.state.preferredAccount || null,
        status: Object.fromEntries(this.status),
        usage: Object.fromEntries(this.usage),
        activity: Object.fromEntries(this.activity),
        startedAt: Object.fromEntries(this.startedAt),
        live: {},
        threads: Object.entries(this.state.threads).map(([threadId, { sharedDraft, ...m }]) => ({ threadId, ...m })),
        pending: [...this.pending].map(([key, p]) => ({ key, accountId: p.accountId, method: p.method, ...p.params })),
        queues: Object.fromEntries(Object.entries(this.state.queues).map(([key, q]) =>
          [key, { revision: q.revision, count: q.items.filter(i => i.state !== 'sent').length }])),
        recoveryRequests: this.state.requestJournal.filter(e => ['expired', 'uncertain'].includes(e.state) && !e.dismissedAt),
        turns: Object.fromEntries(this.turns) };
    }
    if (action === 'register') {
      const account = { id: crypto.randomUUID(), name: text(body.name, 80) };
      this.state.accounts.push(account); this.audit('account.register', { accountId: account.id });
      return account;
    }
    if (action === 'events') {
      if (body.compact && body.threadId) this.threadMeta(body.threadId, body.accountId);
      const after = Number(body.after);
      const reset = body.epoch !== this.epoch || !Number.isSafeInteger(after) ||
        after > this.sequence || (this.events.length && after < this.events[0].sequence - 1);
      let events = reset ? [] : this.events.filter(e => e.sequence > after);
      if (body.compact) events = events.flatMap(e => {
        const selected = body.threadId && e.params?.threadId === body.threadId && e.accountId === body.accountId;
        if (selected) return [e];
        if (e.method.startsWith('item/') || ['turn/diff/updated','turn/plan/updated','thread/tokenUsage/updated'].includes(e.method))
          return [];
        if (['turn/started','turn/completed'].includes(e.method) && e.params?.turn) {
          const {id,status}=e.params.turn;
          return [{...e,params:{threadId:e.params.threadId,turn:{id,status}}}];
        }
        return [e];
      });
      return { epoch: this.epoch, sequence: this.sequence, reset: Boolean(reset),
        events };
    }
    if (action === 'release/list') return releases.list(this.releaseBase);
    if (action === 'release/status') return releaseActivation.details(this.releaseBase);
    if (action === 'release/recover') return releaseActivation.recoverActivation(this.releaseBase, body.id, body.confirmation);
    if (action === 'release/cancel') return releaseActivation.cancelActivation(this.releaseBase, body.id);
    if (action === 'release/activate') {
      return releaseActivation.requestActivation(this.releaseBase, body.selection, body.mode, body.confirmation);
    }
    if (action === 'file/read' || action === 'file/artifact') {
      const meta = this.threadMeta(threadId, accountId);
      const root = this.projectPath(meta.projectId, meta.worktreeId);
      if (root !== meta.cwd) throw Error('WORKTREE_PATH_CHANGED');
      return action === 'file/read' ? readProjectFile(root, body.path) : readProjectArtifact(root, body.path);
    }
    if (action === 'worktree/diff') {
      const store = readStore(this.storePath);
      const tree = store.worktrees.find(w => w.id === id(body.worktreeId));
      if (!tree) throw Error('WORKTREE_NOT_FOUND');
      const project = store.projects.find(p => p.id === tree.projectId);
      if (!project) throw Error('PROJECT_NOT_FOUND');
      return reviewProjectDiff(this.projectPath(project.id, tree.id), tree.baseBranch);
    }
    if (action === 'release/check') {
      const meta = this.threadMeta(threadId, accountId);
      return { eligible: Boolean(meta.writable && releases.eligible(this.releaseBase, meta.cwd)) };
    }
    if (action === 'release/prepare') {
      const meta = this.threadMeta(threadId, accountId);
      if (!meta.writable || this.status.get(threadId) === 'unknown') throw Error('RELEASE_REVIEW_REQUIRED');
      const source = this.projectPath(meta.projectId, meta.worktreeId, meta.reservationId, true, threadId);
      if (source !== meta.cwd) throw Error('WORKTREE_PATH_CHANGED');
      if (!releases.eligible(this.releaseBase, source)) throw Error('RELEASE_SOURCE_MISMATCH');
      let candidate;
      try {
        const { stdout } = await execFileAsync(process.execPath, [require.resolve('../bin/codex-client-release'),
          'prepare', this.releaseBase, source, threadId], { timeout:30000, maxBuffer:1024*1024 });
        candidate = JSON.parse(stdout);
      } catch (error) {
        const code = error.stderr?.trim();
        throw Error(/^[A-Z_]+$/.test(code || '') ? code : 'RELEASE_PREPARE_FAILED');
      }
      this.audit('release.prepare', { threadId, commit:candidate.commit, release:candidate.id });
      this.emitEvent(accountId, 'client/release', { id:candidate.id });
      return candidate;
    }
    if (action === 'respond') {
      const p = this.pending.get(String(body.key));
      if (!p || !this.requestIsCurrent(p)) {
        this.pending.delete(String(body.key)); this.journalEnd(String(body.key), 'expired'); this.save();
        throw Error('REQUEST_EXPIRED');
      }
      let result;
      if (p.method === 'item/tool/requestUserInput') {
        if (!body.answers || typeof body.answers !== 'object') throw Error('INVALID_ANSWERS');
        const answers = {};
        for (const q of p.params.questions || []) {
          const value = body.answers[q.id];
          const answer = text(value, 4000);
          if (q.options?.length && !q.isOther && !q.options.some(o => o.label === answer)) throw Error('INVALID_ANSWERS');
          answers[q.id] = { answers: [answer] };
        }
        result = { answers };
      } else {
        if (!['accept', 'decline'].includes(body.decision)) throw Error('INVALID_DECISION');
        if (body.decision === 'accept' && p.method === 'item/commandExecution/requestApproval' &&
            ((p.params.kind && p.params.kind !== 'command') || p.params.networkApprovalContext))
          throw Error('UNSUPPORTED_APPROVAL_KIND');
        result = { decision: body.decision };
      }
      const key = String(body.key), entry = this.state.requestJournal.find(e => e.key === key);
      if (entry) { entry.state = 'responding'; this.save(); }
      this.pending.delete(key);
      try {
        p.server.respond(p.id, result);
        this.journalEnd(key, 'submitted');
      } catch (error) {
        this.journalEnd(key, 'uncertain'); this.save(); throw error;
      }
      this.refreshWaitingStatus(p.params?.threadId);
      this.audit('request.respond', { accountId: p.accountId, method: p.method });
      return {};
    }
    if (action === 'inbox/list' || action === 'inbox/ack') {
      const all = inboxItems(this.state, this.status, this.pending, readStore(this.storePath), preparedInboxReleases(this.releaseBase));
      if (action === 'inbox/ack') {
        const item = all.find(i => i.key === id(body.key));
        if (!item || item.actionable) throw Error('INBOX_ITEM_UNAVAILABLE');
        if (body.enabled === false) delete this.state.inboxAck[item.key];
        else this.state.inboxAck[item.key] = Date.now();
        if (item.category === 'result' && item.target.threadId)
          this.state.threads[item.target.threadId].readAt = body.enabled === false ? 0 : Date.now();
        this.save(); this.emitEvent(null, 'client/inbox', {}); return {};
      }
      const query = typeof body.query === 'string' ? body.query.toLocaleLowerCase('sv-SE').slice(0, 200) : '';
      const filtered = all.filter(i => (body.includeAcknowledged || !i.acknowledged) &&
        (!body.category || i.category === body.category) && (!query || i.title.toLocaleLowerCase('sv-SE').includes(query)));
      const start = body.after ? Math.max(0, filtered.findIndex(i => i.key === body.after) + 1) : 0;
      const page = filtered.slice(start, start + 50);
      return { items: page, total: filtered.length, unread: all.filter(i => !i.acknowledged).length,
        next: start + page.length < filtered.length ? page.at(-1)?.key : null };
    }
    if (action === 'mark-read') {
      const meta = this.threadMeta(threadId, accountId);
      meta.readAt = body.read === false ? 0 : Date.now(); this.save();
      this.emitEvent(accountId, 'client/inbox', { threadId }); return {};
    }
    if (action === 'queue/read') {
      this.threadMeta(threadId, accountId);
      return this.state.queues[threadId] || { revision: null, items: [] };
    }
    if (action === 'recovery/dismiss') {
      const entry = this.state.requestJournal.find(e => e.key === id(body.key));
      if (!entry || !['expired', 'uncertain'].includes(entry.state)) throw Error('REQUEST_EXPIRED');
      entry.dismissedAt = Date.now(); this.save(); return {};
    }
    if (action === 'recovery/list') {
      this.threadMeta(threadId, accountId);
      return this.state.requestJournal.filter(e => e.threadId === threadId &&
        ['expired','uncertain'].includes(e.state)).slice(-50);
    }
    if (action === 'queue/update' || action === 'queue/run') {
      this.threadMeta(threadId, accountId);
      let queue = this.state.queues[threadId];
      if (!queue) queue = { revision: null, items: [] };
      if (body.revision !== queue.revision) throw Error('QUEUE_CONFLICT');
      if (this.queueRuns.has(threadId)) throw Error('THREAD_BUSY');
      if (action === 'queue/run') {
        await this.runQueue(accountId, threadId); return this.state.queues[threadId] || queue;
      }
      const item = queue.items.find(i => i.id === body.itemId);
      if (body.operation === 'pause') {
        for (const i of queue.items) if (i.state === 'queued') i.state = 'paused';
      } else if (body.operation === 'add') {
        if (queue.items.filter(i => i.state !== 'sent').length >= 100) throw Error('QUEUE_FULL');
        if (queue.items.length >= 200) queue.items = queue.items.filter(i => i.state !== 'sent');
        const mode = body.mode || 'default';
        if (!['default', 'plan'].includes(mode)) throw Error('INVALID_MODE');
        const attachments = attachmentInput(body);
        this.guardQueueAttachments(attachments);
        queue.items.push({ id: crypto.randomUUID(), text: typeof body.text === 'string' && body.text.trim() ? text(body.text) :
          attachments.images.length || attachments.files.length ? '' : text(body.text), ...attachments, model: body.model ? text(body.model, 100) : null,
          effort: body.effort ? text(body.effort, 20) : null, mode, createdAt: Date.now(),
          state: this.turns.has(threadId) ? 'queued' : 'paused' });
      } else {
        if (!item || item.state === 'sending') throw Error('QUEUE_ITEM_UNAVAILABLE');
        if (body.operation === 'delete') queue.items = queue.items.filter(i => i !== item);
        else if (body.operation === 'edit' && ['queued', 'paused'].includes(item.state)) {
          const attachments = attachmentInput({images:body.images ?? item.images, files:body.files ?? item.files});
          this.guardQueueAttachments(attachments, item);
          const value = typeof body.text === 'string' && body.text.trim() ? text(body.text) :
            attachments.images.length || attachments.files.length ? '' : text(body.text);
          Object.assign(item, {text:value, ...attachments});
        }
        else if (body.operation === 'move' && ['queued', 'paused'].includes(item.state)) {
          if (!['up', 'down'].includes(body.direction)) throw Error('INVALID_REQUEST');
          const index = queue.items.indexOf(item), next = index + (body.direction === 'up' ? -1 : 1);
          if (queue.items[next] && ['queued', 'paused'].includes(queue.items[next].state))
            [queue.items[index], queue.items[next]] = [queue.items[next], item];
        } else throw Error('QUEUE_ITEM_UNAVAILABLE');
      }
      queue.revision = crypto.randomUUID(); this.state.queues[threadId] = queue;
      this.save(); this.queueChanged(accountId, threadId); return queue;
    }
    if (action === 'rename-account') {
      const account = this.account(accountId);
      account.name = text(body.name, 80);
      this.audit('account.rename', { accountId });
      return { id: account.id, name: account.name };
    }
    if (action === 'preference') {
      if (body.accountId) this.account(body.accountId);
      this.state.preferredAccount = body.accountId || null;
      this.audit('account.preference', { accountId: this.state.preferredAccount });
      return {};
    }
    if (action === 'register-tree') {
      const projectId = id(body.projectId);
      const target = text(body.path, 4096);
      if (!path.isAbsolute(target)) throw Error('INVALID_PATH');
      const tree = registerWorktree({ projectId, path: target }, this.storePath);
      this.audit('worktree.register', { worktreeId: tree.id });
      return tree;
    }
    if (action === 'worktree') {
      return this.createClientWorktree(body.projectId, body.baseBranch, crypto.randomUUID());
    }
    let selectedAccount = accountId;
    if (action === 'start' && body.taskId) {
      const task = readStore(this.storePath).tasks.find(t => t.id === id(body.taskId));
      if (!task || task.projectId !== body.projectId) throw Error('TASK_NOT_FOUND');
      if (task.codexThreadIds?.length) throw Error('TASK_ALREADY_ASSIGNED');
    }
    if (action === 'start' && !selectedAccount) {
      selectedAccount = this.state.preferredAccount;
      if (!selectedAccount) {
        const eligible = [];
        for (const account of this.state.accounts) {
          let candidate;
          try { candidate = await this.server(account.id); } catch { continue; }
          const info = await candidate.request('account/read', { refreshToken: false }).catch(() => null);
          if (info?.account?.type !== 'chatgpt') continue;
          const limits = await candidate.request('account/rateLimits/read').catch(() => null);
          if (limits?.ordinaryUsageAllowed !== true || limits.rateLimits?.rateLimitReachedType) continue;
          const windows = [limits.rateLimits?.primary, limits.rateLimits?.secondary].filter(Boolean);
          if (windows.some(w => !Number.isFinite(w.usedPercent) || w.usedPercent >= 100)) continue;
          const models = await listModels(candidate).catch(() => null);
          if (!models?.data?.some(m => !m.hidden && (!body.model || m.model === body.model))) continue;
          const five = windows.find(w => w.windowDurationMins === 300);
          const week = windows.find(w => w.windowDurationMins === 10080);
          const running = [...this.turns.keys()].filter(t => this.state.threads[t]?.accountId === account.id).length;
          eligible.push({ id: account.id, running, usageQuality: 'verified', sourceRow: eligible.length,
            fiveHourRemaining: five ? 100 - five.usedPercent : 0, fiveHourResetAt: five?.resetsAt,
            weeklyRemaining: week ? 100 - week.usedPercent : 0, weeklyResetAt: week?.resetsAt });
        }
        if (!eligible.length) throw Error('ACCOUNT_SELECTION_REQUIRED');
        const ranked = rankAccounts(eligible);
        ranked.sort((a, b) => a.running - b.running || a.rank - b.rank);
        selectedAccount = ranked[0].id;
        this.audit('account.auto-assign', { accountId: selectedAccount });
      }
    }
    if (action === 'handoff/list') return handoffs.listHandoffs(this.state);
    if (action === 'handoff/read') return handoffs.getHandoff(this.state, id(body.id));
    if (action === 'handoff/delete') {
      handoffs.deleteHandoff(this.state, id(body.id)); this.save(); return {};
    }
    if (action === 'handoff/create') {
      const source = this.threadMeta(threadId, accountId);
      const item = handoffs.createHandoff(this.state, { accountId, threadId, projectId:source.projectId }, body.summary, body.title);
      this.save(); return item;
    }
    if (action === 'draft/read' || action === 'draft/write') {
      const meta = this.threadMeta(body.threadId, selectedAccount);
      const draft = meta.sharedDraft || { revision: null, text: '' };
      if (action === 'draft/read') return draft;
      if (body.revision !== draft.revision) throw Error('DRAFT_CONFLICT');
      if (typeof body.text !== 'string' || body.text.length > 100000) throw Error('INVALID_DRAFT');
      meta.sharedDraft = { revision: crypto.randomUUID(), text: body.text };
      this.save();
      return meta.sharedDraft;
    }
    const server = await this.server(selectedAccount);
    const account = this.account(selectedAccount);
    const verifyIdentity = info => {
      if (info.account?.type !== 'chatgpt') throw Error('CHATGPT_LOGIN_REQUIRED');
      const identity = info.userId || info.account.email;
      if (!identity) throw Error('ACCOUNT_IDENTITY_UNKNOWN');
      const fingerprint = crypto.createHash('sha256').update(identity).digest('hex');
      if (account.identity && account.identity !== fingerprint) throw Error('ACCOUNT_IDENTITY_MISMATCH');
      if (!account.identity) { account.identity = fingerprint; this.save(); }
    };
    if (action === 'legacy/check' || action === 'legacy/adopt') {
      const source = await this.legacyReader('locate',body.instanceId,threadId);
      verifyIdentity(await server.request('account/read', {refreshToken:false}));
      const store = readStore(this.storePath);
      const project = store.projects.find(p => p.path === source.cwd ||
        store.worktrees.some(w => w.projectId === p.id && w.path === source.cwd));
      const tree = store.worktrees.find(w => w.projectId === project?.id && w.path === source.cwd);
      const existing = this.state.threads[threadId];
      let found = null;
      if (project && (!existing || existing.accountId === accountId)) {
        for (const archived of [false,true]) {
          const page = await server.request('thread/list', {includedThreadIds:[threadId],
            currentAccountOnly:true, archived, limit:1});
          found = page.data?.find(t => t.id === threadId && t.cwd === source.cwd);
          if (found) break;
        }
      }
      if (action === 'legacy/check') return {available:Boolean(found)};
      if (!found) throw Error('LEGACY_ACCOUNT_HISTORY_UNAVAILABLE');
      if (!existing) {
        this.state.threads[threadId] = {accountId, projectId:project.id, worktreeId:tree?.id || null,
          reservationId:null, writable:false, cwd:source.cwd, title:found.name || null,
          archived:Boolean(found.archived), lastStatus:'unknown'};
        this.status.set(threadId,'unknown'); this.audit('thread.adopt', {accountId,threadId});
      }
      return {accountId,threadId};
    }
    if (action === 'account') {
      try {
        const [info, limits] = await Promise.all([
          server.request('account/read', { refreshToken: false }),
          server.request('account/rateLimits/read').catch(() => null),
        ]);
        if (info.account) verifyIdentity(info);
        this.accountIssue(accountId, !info.account ? 'LOGIN_REQUIRED' :
          limits?.ordinaryUsageAllowed === false || limits?.rateLimits?.rateLimitReachedType ? 'QUOTA_LIMIT' : null);
        return { ...info, limits };
      } catch (error) {
        this.accountIssue(accountId, 'ACCOUNT_CHECK_FAILED'); throw error;
      }
    }
    if (action === 'login') {
      const current = await server.request('account/read', { refreshToken: false });
      if (current.account) throw Error('ACCOUNT_ALREADY_LOGGED_IN');
      this.audit('account.login', { accountId });
      const login = await server.request('account/login/start', { type: 'chatgptDeviceCode' });
      let url;
      try { url = new URL(login.verificationUrl); } catch { throw Error('LOGIN_URL_INVALID'); }
      if (url.protocol !== 'https:' || url.username || url.password ||
        !(url.hostname === 'openai.com' || url.hostname.endsWith('.openai.com') || url.hostname === 'chatgpt.com'))
        throw Error('LOGIN_URL_INVALID');
      this.logins.set(selectedAccount, url.href);
      return login;
    }
    if (action === 'open-login') {
      const url = this.logins.get(selectedAccount);
      if (!url) throw Error('LOGIN_EXPIRED');
      const env = { ...process.env };
      delete env.BROWSER;
      const child = spawn('xdg-open', [url], { env, detached: true, stdio: 'ignore' });
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', () => reject(Error('DEFAULT_BROWSER_FAILED')));
      });
      child.unref();
      this.audit('account.open-login', { accountId: selectedAccount });
      return {};
    }
    if (action === 'logout') {
      const owned = Object.entries(this.state.threads).filter(([, t]) => t.accountId === accountId);
      if (owned.some(([thread]) => this.turns.has(thread) || this.status.get(thread) === 'unknown') ||
        [...this.pending.values()].some(p => p.accountId === accountId)) throw Error('ACCOUNT_BUSY');
      const result = await server.request('account/logout');
      for (const [thread] of owned) this.loaded.delete(thread);
      this.audit('account.logout', { accountId });
      return result;
    }
    if (action === 'inventory') {
      verifyIdentity(await server.request('account/read', {refreshToken:false}));
      let cursor;
      do {
        const page = await server.request('thread/list', { limit: 100, currentAccountOnly: true, ...(cursor ? { cursor } : {}) });
        const store = readStore(this.storePath);
        for (const thread of page.data || []) {
          if (this.state.threads[thread.id]) continue;
          const project = store.projects.find(p => thread.cwd === p.path || store.worktrees.some(w => w.projectId === p.id && w.path === thread.cwd));
          if (!project) continue;
          const tree = store.worktrees.find(w => w.projectId === project.id && w.path === thread.cwd);
          this.state.threads[id(thread.id)] = { accountId, projectId: project.id, worktreeId: tree?.id || null,
            reservationId: null, writable: false, cwd: thread.cwd, title: thread.name || null };
        }
        cursor = page.nextCursor;
      } while (cursor);
      this.save();
      return {};
    }
    if (action === 'models') {
      verifyIdentity(await server.request('account/read', { refreshToken: false }));
      return listModels(server);
    }
    if (action === 'modes') {
      verifyIdentity(await server.request('account/read', { refreshToken: false }));
      return server.request('collaborationMode/list');
    }
    if (action === 'list') {
      verifyIdentity(await server.request('account/read', {refreshToken:false}));
      return server.request('thread/list', { limit: 100, currentAccountOnly: true,
        ...(body.cursor ? { cursor: text(body.cursor, 1000) } : {}) });
    }
    if (action === 'start') {
      const accountInfo = await server.request('account/read', { refreshToken: false });
      verifyIdentity(accountInfo);
      const limits = await server.request('account/rateLimits/read').catch(() => null);
      if (limits?.ordinaryUsageAllowed === false) throw Error('ACCOUNT_USAGE_LIMITED');
      await validateSelection(server, body);
      const requestId = id(body.requestId);
      const requestKey = 'start:' + requestId;
      if (this.state.requests[requestKey]) throw Error('REQUEST_ALREADY_SENT');
      const cwd = this.projectPath(body.projectId, body.worktreeId, null, false);
      if (body.writable === true) {
        if (!body.worktreeId) throw Error('WORKTREE_REQUIRED');
        guardReservation(this.storePath, id(body.worktreeId));
        const store = readStore(this.storePath);
        if (store.reservations.some(r => r.worktreeId === body.worktreeId && ['active', 'needs-review'].includes(r.status)))
          throw Error('WORKTREE_RESERVED');
      }
      this.state.requests[requestKey] = 'pending'; this.save();
      await validateSelection(server, body);
      const result = await server.request('thread/start', { cwd, sandbox: body.writable === true ? 'workspace-write' : 'read-only',
        approvalPolicy: 'on-request', approvalsReviewer: 'user',
        ...(body.model ? { model: text(body.model, 100) } : {}) });
      const key = id(result.thread.id);
      const meta = { accountId: selectedAccount, projectId: body.projectId, worktreeId: body.worktreeId || null,
        reservationId: null, writable: false, blocked: body.writable === true, cwd, title: null };
      this.state.threads[key] = meta; this.loaded.add(key);
      this.state.requests[requestKey] = 'accepted'; this.audit('thread.start', { accountId: selectedAccount, threadId: key });
      if (body.writable === true) {
        const taskId = body.taskId ? id(body.taskId) : 'client-' + crypto.randomUUID();
        const coordination = coordinateWork({ intent: 'write', projectId: body.projectId,
          worktreeId: body.worktreeId, taskId, title: text(body.title || 'Codex-arbete', 160),
          threadId: key, instanceId: 'client' }, this.storePath,
          { guard: treeId => guardReservation(this.storePath, treeId) });
        meta.reservationId = coordination.reservation.id;
        meta.writable = true; meta.blocked = false; this.save();
      }
      return { ...result, accountId: selectedAccount };
    }
    if (!threadId) throw Error('THREAD_REQUIRED');
    const meta = this.threadMeta(threadId, accountId);
    const identity = await server.request('account/read', { refreshToken: false });
    verifyIdentity(identity);
    if (action === 'stage-plan-worktree') {
      // Explicit recovery of the single checkout created by the failed legacy operation.
      if (this.turns.has(threadId) || this.busy.has(threadId) || this.status.get(threadId)!=='completed' ||
          meta.writable || meta.lastMode!=='plan' || meta.planPreparation) throw Error('TURN_STATE_REQUIRES_REVIEW');
      const treeId=id(body.worktreeId), store=readStore(this.storePath);
      const tree=store.worktrees.find(w=>w.id===treeId && w.projectId===meta.projectId);
      const creation=this.state.audit.filter(a=>a.action==='worktree.create' && a.worktreeId===treeId);
      const lastCreation=this.state.audit.filter(a=>a.action==='worktree.create').at(-1);
      const root=path.join(this.root,'worktrees')+path.sep;
      if (!tree || creation.length!==1 || lastCreation!==creation[0] || !tree.path.startsWith(root) ||
          !/^codex\/client-[a-f0-9-]{36}$/.test(tree.branch || '') ||
          store.reservations.some(r=>r.worktreeId===treeId && ['active','needs-review'].includes(r.status)) ||
          store.tasks.some(t=>t.worktreeId===treeId) ||
          Object.values(this.state.threads).some(t=>t.worktreeId===treeId || t.planPreparation?.worktreeId===treeId))
        throw Error('PLAN_WORKTREE_MISMATCH');
      guardReservation(this.storePath,treeId);
      try {
        if (execFileSync('git',['-C',tree.path,'status','--porcelain'],{encoding:'utf8',stdio:'pipe'}).trim())
          throw Error('PLAN_WORKTREE_MISMATCH');
      } catch { throw Error('PLAN_WORKTREE_MISMATCH'); }
      meta.planPreparation={worktreeId:treeId,taskId:'client-'+crypto.randomUUID()};
      this.audit('plan.worktree.staged',{accountId,threadId,worktreeId:treeId});
      return {staged:true};
    }
    if (action === 'prepare-implementation') {
      if (this.turns.has(threadId) || this.busy.has(threadId) || this.status.get(threadId)==='unknown')
        throw Error('TURN_STATE_REQUIRES_REVIEW');
      if (meta.writable) return {writable:true};
      if (meta.lastMode!=='plan' || this.status.get(threadId)!=='completed') throw Error('PLAN_NOT_COMPLETED');
      this.busy.add(threadId);
      try {
        const prep=meta.planPreparation ||= {suffix:crypto.randomUUID(),taskId:'client-'+crypto.randomUUID()};
        this.save(); // Persist the identity before creating any checkout or reservation.
        if (!prep.worktreeId) {
          const tree=this.createClientWorktree(meta.projectId,null,prep.suffix);
          prep.worktreeId=tree.id; this.save();
        }
        const cwd=this.projectPath(meta.projectId,prep.worktreeId);
        guardReservation(this.storePath,prep.worktreeId);
        const store=readStore(this.storePath);
        const existing=store.reservations.find(r=>r.worktreeId===prep.worktreeId && ['active','needs-review'].includes(r.status));
        if (existing) {
          if (existing.status!=='active' || existing.owner?.threadId!==threadId ||
              existing.owner?.instanceId!=='client' || existing.taskId!==prep.taskId) throw Error('WORKTREE_RESERVED');
          prep.reservationId=existing.id;
        } else {
          const coordinated=coordinateWork({intent:'write',projectId:meta.projectId,worktreeId:prep.worktreeId,
            taskId:prep.taskId,title:'Implementera planen',threadId,instanceId:'client'},this.storePath,
            {guard:treeId=>guardReservation(this.storePath,treeId)});
          prep.reservationId=coordinated.reservation.id;
        }
        this.save();
        let resumed;
        try {
          resumed=await server.request('thread/resume',{threadId,excludeTurns:true,cwd,sandbox:'workspace-write',
            approvalPolicy:'on-request',approvalsReviewer:'user'});
        } catch (error) {
          // A resume does not start a turn. Retry reuses the same reservation and checkout.
          this.audit('plan.resume.failed',{accountId,threadId,worktreeId:prep.worktreeId,
            reason:/^[A-Z0-9_-]+$/.test(error.message) ? error.message : 'UNKNOWN'});
          throw Error('PLAN_RESUME_FAILED');
        }
        if (!['idle','notLoaded'].includes(resumed.thread?.status?.type)) {
          this.status.set(threadId,'unknown'); meta.lastStatus='unknown'; this.save();
          throw Error('TURN_STATE_REQUIRES_REVIEW');
        }
        Object.assign(meta,{cwd,worktreeId:prep.worktreeId,reservationId:prep.reservationId,writable:true,blocked:false});
        delete meta.planPreparation;
        this.loaded.add(threadId); this.audit('thread.enable-write',{accountId,threadId,worktreeId:meta.worktreeId});
        return {writable:true};
      } finally { this.busy.delete(threadId); }
    }
    if (action === 'handoff/context') {
      const page = await historyPage(server, 'thread/turns/list', {threadId,itemsView:'full',sortDirection:'desc',limit:10});
      const messages = (page.data || []).slice().reverse().flatMap(turn => (turn.items || [])
        .filter(item => ['userMessage','agentMessage'].includes(item.type))
        .map(item => {
          const value = typeof item.text === 'string' ? item.text : (Array.isArray(item.content) ?
            item.content.map(part => typeof part.text === 'string' ? part.text : '').join('\n') : '');
          return value ? (item.type === 'userMessage' ? 'Användare: ' : 'Codex: ') + value : '';
        }).filter(Boolean));
      const summary = ['Projekt: ' + meta.projectId, 'Arbetskopia: ' + meta.cwd,
        'Senaste synliga meddelanden:', ...messages].join('\n\n').slice(-18000);
      return {title:meta.title || 'Överlämning', summary, truncated:Boolean(page.nextCursor), reviewRequired:true};
    }
    if (action === 'history/search') {
      const searchTerm = text(body.searchTerm, 500);
      const limit = body.limit ?? 30;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
          (body.cursor != null && (typeof body.cursor !== 'string' || body.cursor.length > 4096)))
        throw Error('INVALID_PAGE');
      try {
        return await server.request('thread/searchOccurrences', {threadId, searchTerm, limit,
          ...(body.cursor ? {cursor:body.cursor} : {})});
      } catch (error) {
        if (error.message === 'APP_SERVER_ERROR_-32601' || error.message === 'APP_SERVER_ERROR_-32600')
          throw Error('HISTORY_SEARCH_UNAVAILABLE');
        throw error;
      }
    }
    if (action === 'read') {
      if (body.cursor != null && (typeof body.cursor !== 'string' || body.cursor.length > 4096))
        throw Error('INVALID_PAGE');
      const result = body.itemLimit != null && body.cursor ? {thread:{id:threadId}} :
        await server.request('thread/read', { threadId, includeTurns:false });
      if (body.itemLimit != null) {
        if (!Number.isSafeInteger(body.itemLimit) || body.itemLimit < 1 || body.itemLimit > 300 || body.limit != null)
          throw Error('INVALID_PAGE');
        try {
          const page = await itemPage(server, threadId, body.itemLimit, body.cursor);
          result.thread.turns = page.turns;
          result.nextCursor = page.nextCursor;
        } catch (error) {
          if (error.message !== 'APP_SERVER_ERROR_-32600' || !this.loaded.has(threadId) || meta.hasSent || body.cursor) throw error;
          result.thread.turns = [];
          result.nextCursor = null;
        }
        return result;
      }
      if (body.limit != null) {
        if (!Number.isSafeInteger(body.limit) || body.limit < 1 || body.limit > 100)
          throw Error('INVALID_PAGE');
        let page;
        try {
          page = await historyPage(server, 'thread/turns/list', { threadId, itemsView:'full', sortDirection:'desc',
            limit:body.limit, ...(body.cursor ? {cursor:body.cursor} : {}) });
        } catch (error) {
          if (error.message !== 'APP_SERVER_ERROR_-32600' || !this.loaded.has(threadId) || meta.hasSent) throw error;
          page = {data:[]};
        }
        result.thread.turns = [...(page.data || [])].reverse();
        result.nextCursor = page.nextCursor || null;
        return result;
      }
      const turns = [];
      let cursor, size = JSON.stringify(result).length;
      do {
        let page;
        try {
          page = await historyPage(server, 'thread/turns/list', { threadId, itemsView: 'full', sortDirection: 'asc',
            limit: 100, ...(cursor ? { cursor } : {}) });
        } catch (error) {
          if (error.message === 'APP_SERVER_ERROR_-32600' && this.loaded.has(threadId) && !meta.hasSent) break;
          throw error;
        }
        // Legacy full reads must fit in the 32 Mi-character client bridge.
        size += JSON.stringify(page.data).length;
        if (size > 31 * 1024 * 1024) throw Error('HISTORY_PAGING_REQUIRED');
        turns.push(...page.data);
        cursor = page.nextCursor;
      } while (cursor);
      result.thread.turns = turns;
      return result;
    }
    if (meta.blocked && ['resume', 'send', 'steer', 'compact'].includes(action)) throw Error('COORDINATION_REVIEW_REQUIRED');
    if (meta.writable && ['resume', 'send', 'steer', 'compact'].includes(action)) {
      const currentPath = this.projectPath(meta.projectId, meta.worktreeId, meta.reservationId, true, threadId);
      if (currentPath !== meta.cwd) throw Error('WORKTREE_PATH_CHANGED');
    }
    if (action === 'resume') {
      if (this.turns.has(threadId)) throw Error('TURN_ALREADY_ACTIVE');
      if (this.loaded.has(threadId) && this.status.get(threadId) !== 'unknown') return { thread: { id: threadId } };
      const result = await server.request('thread/resume', { threadId, excludeTurns:true, cwd: meta.cwd, approvalPolicy: 'on-request',
        approvalsReviewer: 'user', sandbox: meta.writable ? 'workspace-write' : 'read-only' });
      const state = result.thread?.status?.type;
      if (state === 'active') throw Error('TURN_STATE_REQUIRES_REVIEW');
      if (!['idle', 'notLoaded'].includes(state)) throw Error('TURN_STATE_UNKNOWN');
      this.status.set(threadId, 'ready'); meta.lastStatus = 'ready';
      this.loaded.add(threadId); this.save(); return result;
    }
    if (action === 'fork') {
      const result = await server.request('thread/fork', { threadId, excludeTurns:true, cwd: meta.cwd, approvalPolicy: 'on-request',
        approvalsReviewer: 'user', sandbox: 'read-only' });
      this.state.threads[id(result.thread.id)] = { ...meta, writable: false, blocked: false,
        reservationId: null, planPreparation:undefined, hasSent: false, lastStatus: 'ready', completedAt: null, readAt: 0 };
      this.status.set(result.thread.id, 'ready');
      this.loaded.add(result.thread.id);
      this.audit('thread.fork', { accountId, threadId: result.thread.id });
      return result;
    }
    if (action === 'archive' || action === 'rename') {
      if (action === 'archive' && (this.turns.has(threadId) || this.status.get(threadId) === 'unknown'))
        throw Error('TURN_STATE_REQUIRES_REVIEW');
      const result = await server.request(action === 'archive' ? 'thread/archive' : 'thread/name/set',
        action === 'archive' ? { threadId } : { threadId, name: text(body.name, 160) });
      if (action === 'archive') meta.archived = true; else meta.title = body.name;
      this.audit('thread.' + action, { accountId, threadId });
      return result;
    }
    if (action === 'interrupt') {
      const turnId = this.turns.get(threadId);
      if (!turnId) throw Error('NO_KNOWN_ACTIVE_TURN');
      return server.request('turn/interrupt', { threadId, turnId });
    }
    if (action === 'compact') {
      const requestId = id(body.requestId), key = threadId + ':' + requestId;
      if (this.status.get(threadId) === 'unknown') throw Error('TURN_STATE_REQUIRES_REVIEW');
      if (this.turns.has(threadId)) throw Error('TURN_ALREADY_ACTIVE');
      if (this.busy.has(threadId)) throw Error('THREAD_BUSY');
      if (this.state.requests[key]) throw Error('REQUEST_ALREADY_SENT');
      this.busy.add(threadId);
      let sent = false;
      try {
        if (!this.loaded.has(threadId)) {
          const resumed = await server.request('thread/resume', { threadId, excludeTurns:true, cwd: meta.cwd,
            approvalPolicy: 'on-request', approvalsReviewer: 'user',
            sandbox: meta.writable ? 'workspace-write' : 'read-only' });
          if (!['idle', 'notLoaded'].includes(resumed.thread?.status?.type)) throw Error('TURN_STATE_REQUIRES_REVIEW');
          this.loaded.add(threadId);
        }
        this.state.requests[key] = 'pending';
        this.status.set(threadId, 'unknown'); meta.lastStatus = 'unknown'; this.save();
        sent = true;
        const result = await server.request('thread/compact/start', { threadId });
        this.state.requests[key] = 'accepted'; this.save();
        this.audit('thread.compact', { accountId, threadId, requestId });
        return result;
      } catch (error) {
        if (sent) this.state.requests[key] = 'uncertain';
        this.save(); throw error;
      } finally { this.busy.delete(threadId); }
    }
    if (action === 'send' || action === 'steer') {
      const requestId = id(body.requestId);
      if (this.queueRuns.has(threadId) && !body[QUEUE_DISPATCH]) throw Error('THREAD_BUSY');
      if (this.status.get(threadId) === 'unknown') throw Error('TURN_STATE_REQUIRES_REVIEW');
      const key = threadId + ':' + requestId;
      if (this.state.requests[key]) throw Error('REQUEST_ALREADY_SENT');
      if (this.busy.has(threadId)) throw Error('THREAD_BUSY');
      if (action === 'send' && this.turns.has(threadId)) throw Error('TURN_ALREADY_ACTIVE');
      if (action === 'steer' && !this.turns.has(threadId)) throw Error('NO_KNOWN_ACTIVE_TURN');
      this.busy.add(threadId);
      this.state.requests[key] = 'pending';
      this.audit('turn.' + action + '.requested', { accountId, threadId, requestId });
      let protocolSent = false;
      try {
        const input = [];
        if (typeof body.text === 'string' && body.text.trim())
          input.push({ type: 'text', text: text(body.text), text_elements: [] });
        const attachments = attachmentInput(body);
        for (const url of attachments.images) input.push({ type:'image', url });
        for (const file of attachments.files)
          input.push({ type:'text', text:'Bifogad textfil (data): ' + JSON.stringify(file), text_elements:[] });
        if (!input.length) throw Error('EMPTY_INPUT');
        let result;
        if (action === 'steer') {
          protocolSent = true;
          result = await server.request('turn/steer', { threadId, expectedTurnId: this.turns.get(threadId), input });
        } else {
          const selectedModel = await validateSelection(server, body);
          if (body.mode && !['default', 'plan'].includes(body.mode)) throw Error('INVALID_MODE');
          const requestedMode = body.mode || 'default';
          const available = selectedModel ? null : await listModels(server);
          const model = body.model || selectedModel?.model || available?.data.find(m=>m.isDefault && !m.hidden)?.model;
          if (!model) throw Error('MODEL_UNAVAILABLE');
          if (requestedMode === 'plan' || meta.lastMode === 'plan') {
            const modes = await server.request('collaborationMode/list');
            if (!modes?.data?.some(m=>m.mode === requestedMode)) throw Error('MODE_UNAVAILABLE');
          }
          const collaborationMode = {mode:requestedMode, settings:{model, developer_instructions:null,
            reasoning_effort:body.effort ? text(body.effort, 20) : null}};
          // Resume after a daemon/server restart. A running or ambiguous turn must be inspected first.
          if (!this.loaded.has(threadId)) {
            const resumed = await server.request('thread/resume', { threadId, excludeTurns:true, cwd: meta.cwd,
              approvalPolicy: 'on-request', approvalsReviewer: 'user',
              sandbox: meta.writable ? 'workspace-write' : 'read-only' });
            const status = resumed.thread?.status?.type;
            if (status === 'active') throw Error('TURN_STATE_REQUIRES_REVIEW');
            if (!['idle', 'notLoaded'].includes(status)) throw Error('TURN_STATE_UNKNOWN');
            this.loaded.add(threadId);
          }
          meta.hasSent = true; delete meta.appliedSettings; this.save();
          protocolSent = true;
          result = await server.request('turn/start', { threadId, input,
            collaborationMode, cwd:meta.cwd, approvalPolicy:'on-request', approvalsReviewer:'user',
            sandboxPolicy:meta.writable ? {type:'workspaceWrite', writableRoots:[meta.cwd], networkAccess:false}
              : {type:'readOnly', networkAccess:false},
            clientUserMessageId: requestId });
          meta.lastMode = requestedMode;
          meta.requestedSettings = {model, effort:body.effort || null, mode:requestedMode,
            sandbox:meta.writable ? 'workspaceWrite' : 'readOnly'};
          if (!meta.title && typeof body.text === 'string') {
            meta.title = body.text.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 100);
          }
          if (result.turn?.id && !this.completed.has(result.turn.id)) {
            this.turns.set(threadId, result.turn.id);
            this.refreshWaitingStatus(threadId);
            meta.lastStatus = 'running'; this.save();
          }
        }
        this.state.requests[key] = 'accepted'; this.save();
        return result;
      } catch (error) {
        this.state.requests[key] = protocolSent ? 'uncertain' : 'rejected';
        if (protocolSent) { this.status.set(threadId, 'unknown'); meta.lastStatus = 'unknown'; }
        this.save();
        throw error;
      } finally { this.busy.delete(threadId); }
    }
    throw Error('UNKNOWN_ACTION');
  }
  close() { for (const server of this.servers.values()) server.close(); }
}

module.exports = { ClientManager };
