'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { fork } = require('node:child_process');
const { acquireOperationLock } = require('./codex-operation-lock');
const { readStore, transact } = require('./codex-center-store');
const { runGit } = require('./codex-center-git');
const { readStatusPreferences } = require('./codex-status-preferences');
const { readRegistry, instanceNamespaces } = require('./codex-instances');
const { normalizeState } = require('./codex-turn-observer');
const { normalizeResumeState, emptyResumeState } = require('./codex-manual-resume');
const { automationDecision } = require('./codex-auto-continue');
const { CAPABILITIES } = require('./codex-center-capabilities');
const { coordinationView, resultEvents, registerObservations } = require('./codex-center-coordination');

const HOUR = 3600000;
const DAY = 24 * HOUR;
const PREF_DEFAULTS = Object.freeze({ pinnedThreads: [], pinnedProjects: [], hiddenProjects: [],
  acknowledgements: {}, notifications: false, notificationTypes: ['failed', 'blocked', 'review'],
  autoSimulation: 'OFF', autoSimulations: {} });

function readJson(filename, fallback) {
  try { return JSON.parse(fs.readFileSync(filename, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return structuredClone(fallback); throw new Error('DEV_STATE_INVALID'); }
}

function writeJson(filename, value) {
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const temporary = filename + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, filename);
  } finally { try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
}

function preferences(filename) {
  return { ...structuredClone(PREF_DEFAULTS), ...readJson(filename, {}) };
}

function updatePreferences(filename, change) {
  const release = acquireOperationLock(filename + '.lock');
  try {
    const next = preferences(filename);
    change(next);
    writeJson(filename, next);
    return next;
  } finally { release(); }
}

function protectedWorktree(worktree, project) {
  if (!project || !worktree?.path) return true;
  const branch = worktree.branch;
  if (!branch) return true;
  const normalize = value => String(value).replace(/^refs\/heads\//, '')
    .replace(/^refs\/remotes\/[^/]+\//, '').replace(/^origin\//, '');
  return path.resolve(worktree.path) === path.resolve(project.path) ||
    Boolean(branch && [...(project.protectedBranches || []), project.developmentBranch,
      project.productionBranch].filter(Boolean).map(normalize).includes(normalize(branch)));
}

// Recheck the checkout at reservation time, independently of the cached inventory.
function guardReservation(storePath, worktreeId) {
  const store = readStore(storePath);
  const worktree = store.worktrees.find(item => item.id === worktreeId);
  const project = store.projects.find(item => item.id === worktree?.projectId);
  if (!worktree || !project) throw new Error('WORKTREE_NOT_FOUND');
  const branch = runGit(worktree.path, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (!branch.ok) throw new Error('WORKTREE_PROTECTION_UNKNOWN');
  const common = runGit(worktree.path, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (!common.ok || path.resolve(common.stdout.trim()) !== path.resolve(project.gitCommonDir)) throw new Error('WORKTREE_PROJECT_MISMATCH');
  if (protectedWorktree({ ...worktree, branch: branch.stdout.trim() }, project)) throw new Error('WORKTREE_PROTECTED');
}

function attentionItems(threads, tasks, prefs, now = Date.now()) {
  const result = [];
  function add(type, id, title, at, extra) {
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify([type, id, at || null])).digest('hex').slice(0, 24);
    const acknowledged = Boolean(prefs.acknowledgements[fingerprint]);
    const historical = !at || now - Number(at) > 48 * HOUR;
    result.push({ type, id, title, at: at || null, fingerprint, acknowledged, historical, ...extra });
  }
  for (const thread of threads) {
    const signal = thread.hookSignal;
    if (signal && signal.at <= now && now - signal.at <= 120000 &&
        (signal.event === 'PermissionRequest' || (signal.event === 'PreToolUse' && signal.category === 'user-input'))) {
      add(signal.event === 'PermissionRequest' ? 'approval-observed' : 'input-observed', thread.id,
        thread.title || 'Namnlös tråd', signal.at,
        { instanceId: thread.instanceId, projectId: thread.project?.id || null, kind: 'thread' });
    }
    if (['failed', 'interrupted', 'aborted', 'limited'].includes(thread.activity.state)) {
      add(thread.activity.state, thread.id, thread.title || 'Namnlös tråd',
        thread.activity.observedAtMs || thread.lastActivityAt,
        { instanceId: thread.instanceId, projectId: thread.project?.id || null, kind: 'thread' });
    }
  }
  for (const task of tasks) if (['blocked', 'review'].includes(task.status)) {
    add(task.status, task.id, task.title, Date.parse(task.updatedAt) || null, { projectId: task.projectId, kind: 'task' });
  }
  return result.sort((a, b) => Number(b.at || 0) - Number(a.at || 0));
}

function aggregate({ store, threadView, inventory, prefs, now = Date.now() }) {
  const threads = (threadView?.threads || []).map(thread => {
    const task = store.tasks.find(item => (item.codexThreadIds || []).includes(thread.id));
    const project = task && store.projects.find(item => item.id === task.projectId);
    return { ...thread, inferredProject: thread.project,
      project: project ? { id: project.id, name: project.name, source: 'linked-task' } : thread.project,
      task: task ? { id: task.id, title: task.title, status: task.status } : null };
  });
  const worktrees = (inventory?.worktrees || []).map(w => ({ ...w,
    protected: protectedWorktree(w, store.projects.find(p => p.id === w.projectId)),
    taskIds: store.tasks.filter(t => t.worktreeId === w.id).map(t => t.id),
    threadIds: [...new Set([...(w.threadIds || []), ...threads.filter(t => t.cwd && (
      t.cwd === w.path || t.cwd.startsWith(w.path + path.sep))).map(t => t.id),
      ...store.tasks.filter(t => t.worktreeId === w.id).flatMap(t => t.codexThreadIds || [])])],
  }));
  for (const worktree of worktrees) {
    const related = threads.filter(thread => worktree.threadIds.includes(thread.id));
    worktree.lastActivityAt = Math.max(0, ...related.map(thread => Number(thread.lastActivityAt) || 0)) || null;
    worktree.activeThreadCount = related.filter(thread => thread.activity.state === 'running').length;
  }
  const attention = attentionItems(threads, store.tasks, prefs, now);
  const projects = store.projects.map(p => {
    const related = threads.filter(t => t.project?.id === p.id);
    const work = worktrees.filter(w => w.projectId === p.id);
    const tasks = store.tasks.filter(t => t.projectId === p.id);
    return { ...p, pinned: prefs.pinnedProjects.includes(p.id), hidden: prefs.hiddenProjects.includes(p.id),
      counts: { threads: related.length, running: related.filter(t => t.activity.state === 'running').length,
        worktrees: work.length, activeTasks: tasks.filter(t => !['done', 'cancelled'].includes(t.status)).length,
        attention: attention.filter(a => a.projectId === p.id && !a.acknowledged && !a.historical).length } };
  });
  const enrichedThreads = threads.map(t => ({ ...t,
    pinned: prefs.pinnedThreads.includes(t.instanceId + ':' + t.id),
    task: (() => { const task = store.tasks.find(item => (item.codexThreadIds || []).includes(t.id));
      return task ? { id: task.id, title: task.title, status: task.status } : null; })(),
    worktreeId: worktrees.find(w => t.cwd && (t.cwd === w.path || t.cwd.startsWith(w.path + path.sep)))?.id || null,
    attention: attention.filter(a => a.kind === 'thread' && a.id === t.id && a.instanceId === t.instanceId && !a.acknowledged && !a.historical),
  }));
  return { projects, threads: enrichedThreads, worktrees, tasks: store.tasks, reservations: store.reservations,
    attention, preferences: prefs, inventory: { updatedAt: inventory?.updatedAt || null,
      errors: inventory?.errors || [], refreshing: inventory?.refreshing || false },
    generatedAt: new Date(now).toISOString() };
}

function createOperations({ storePath, loc, workerPath, getThreads, getAccounts = () => null }) {
  const directory = path.dirname(storePath);
  const prefsPath = path.join(directory, 'operations.json');
  const cachePath = path.join(directory, 'inventory.json');
  const resultsPath = path.join(directory, 'results.json');
  const observationsPath = path.join(directory, 'observations.json');
  let inventory = readJson(cachePath, { worktrees: [], errors: [], updatedAt: null, disk: {} });
  let child = null;
  let diskChild = null;
  let lastScan = 0;
  let stopped = false;
  function refresh() {
    if (child || stopped) return false;
    lastScan = Date.now();
    child = fork(workerPath, ['inventory'], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { ...process.env, CODEX_CENTER_STORE: storePath } });
    child.on('message', value => {
      if (!value || !Array.isArray(value.worktrees)) return;
      inventory = { ...value, disk: inventory.disk || {} };
      writeJson(cachePath, inventory);
    });
    child.on('error', () => {});
    child.on('exit', () => { child = null; });
    return true;
  }
  function measure(worktreeId) {
    if (diskChild || stopped) return false;
    const item = inventory.worktrees.find(w => w.id === worktreeId);
    if (!item) throw new Error('WORKTREE_NOT_FOUND');
    const cached = inventory.disk?.[worktreeId];
    if (cached && Date.now() - cached.at < HOUR) return false;
    diskChild = fork(workerPath, ['disk', item.path, item.projectId], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { ...process.env, CODEX_CENTER_STORE: storePath } });
    diskChild.on('message', value => {
      inventory.disk ||= {};
      inventory.disk[worktreeId] = { ...value, at: Date.now() };
      writeJson(cachePath, inventory);
    });
    diskChild.on('error', () => {});
    diskChild.on('exit', () => { diskChild = null; });
    return true;
  }
  function observe(threadView) {
    if (!threadView?.threads) return;
    const release = acquireOperationLock(resultsPath + '.lock');
    try {
      const previous = readJson(resultsPath, null);
      const next = resultEvents(threadView.threads, previous);
      writeJson(resultsPath, next);
      const old = readJson(observationsPath, {});
      const registered = registerObservations(threadView.threads, readStore(storePath), old);
      if (registered.changed) writeJson(observationsPath, registered.observations);
    } finally { release(); }
  }
  function action(body) {
    if (body.type === 'acknowledge-result') {
      if (!/^[a-f0-9]{24}$/.test(body.id || '')) throw new Error('INVALID_ID');
      const release = acquireOperationLock(resultsPath + '.lock');
      try {
        const results = readJson(resultsPath, null);
        const item = results?.results.find(r => r.id === body.id);
        if (!item) throw new Error('RESULT_NOT_FOUND');
        item.acknowledged = body.enabled !== false;
        writeJson(resultsPath, results);
        return { acknowledged: item.acknowledged };
      } finally { release(); }
    }
    if (body.type === 'refresh') return { started: refresh() };
    if (body.type === 'measure') return { started: measure(body.id) };
    if (body.type === 'preview-account') {
      const account = getAccounts()?.accounts.find(a => a.accountRef === body.id);
      if (!account) throw new Error('ACCOUNT_NOT_FOUND');
      const operation = body.operation || 'switch';
      if (!['switch', 'repair', 'fiveHour', 'weekly'].includes(operation)) throw new Error('INVALID_OPERATION');
      const eligible = operation === 'switch' ? account.usageQuality === 'verified' : Boolean(account.previews?.[operation]);
      return { simulated: true, operation, eligible, active: account.active, quality: account.usageQuality,
        reason: eligible ? 'Grundvillkor observerade. Ytterligare kontroller krävs före verklig åtgärd.' :
          'Grundvillkor saknas eller kan inte verifieras. Ingen åtgärd utfördes.' };
    }
    if (body.type === 'preview-auto') {
      const instance = readRegistry(loc).instances.find(item => item.instanceId === body.instanceId);
      if (!instance) throw new Error('INSTANCE_NOT_FOUND');
      const ns = instanceNamespaces(instance);
      const prefs = preferences(prefsPath);
      const simulationMode = prefs.autoSimulations?.[instance.instanceId] || prefs.autoSimulation;
      const optional = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
        catch (error) { return error.code === 'ENOENT' ? fallback : { unverified: true }; } };
      const registry = optional(path.join(instance.codexHome, 'accounts', 'registry.json'), null);
      const globalAuth = optional(path.join(instance.codexHome, 'auth.json'), null);
      const usageCache = optional(path.join(loc.cacheHome, 'codex-account-switcher', 'usage.json'), null);
      if (!registry || !globalAuth || !usageCache || registry.unverified || globalAuth.unverified || usageCache.unverified) {
        return { simulated: true, action: 'blocked', reason: 'account-state-unverified' };
      }
      const accounts = Array.isArray(registry.accounts) ? registry.accounts : Object.values(registry.accounts || {});
      const rawEvents = optional(path.join(ns.state, 'turn-events.json'), null);
      if (simulationMode === 'HEADLESS' && !Number.isFinite(rawEvents?.worker?.heartbeatAtMs)) {
        return { simulated: true, action: 'blocked', reason: 'observer-unverified' };
      }
      const eventState = normalizeState(rawEvents);
      const resumeState = normalizeResumeState(optional(path.join(ns.state, 'manual-resume.json'), emptyResumeState()));
      const journal = optional(path.join(ns.journals, 'continuation-drafts.json'), { version: 1, claims: {} });
      const decision = automationDecision({ preferences: { autoMode: simulationMode },
        registry, globalAuth, usageCache, eventState, resumeState,
        manualDraftJournal: journal.version === 1 ? journal : { unverified: true },
        selectors: accounts.map(account => account.account_key) });
      return { simulated: true, action: decision.action, reason: decision.reason || null,
        candidateCount: decision.candidates?.length || 0 };
    }
    if (body.type === 'preview-resume') {
      const thread = getThreads()?.threads.find(t => t.id === body.id && t.instanceId === body.instanceId);
      if (!thread) throw new Error('THREAD_NOT_FOUND');
      return { simulated: true, eligible: false, state: thread.activity.state,
        reason: 'Fortsättning kräver verifierad körningsidentitet, konto och exklusiv klient. DEV startar ingen körning.' };
    }
    if (body.type === 'project-settings') {
      return transact(storePath, store => {
        const project = store.projects.find(p => p.id === body.id);
        if (!project) throw new Error('PROJECT_NOT_FOUND');
        for (const key of ['developmentBranch', 'productionBranch']) {
          if (!(key in body)) continue;
          const value = body[key] || null;
          if (value && (typeof value !== 'string' || !/^[a-zA-Z0-9._/-]{1,160}$/.test(value) || value.includes('..') || value.startsWith('-'))) throw new Error('INVALID_BRANCH');
          project[key] = value;
        }
        project.protectedBranches = [...new Set([...(project.protectedBranches || []),
          project.developmentBranch, project.productionBranch].filter(Boolean))];
        project.updatedAt = new Date().toISOString();
        return project;
      }).result;
    }
    const prefs = updatePreferences(prefsPath, next => {
      if (['pin-thread', 'pin-project', 'hide-project'].includes(body.type)) {
        if (typeof body.id !== 'string' || body.id.length > 200 || !body.id) throw new Error('INVALID_ID');
        const key = { 'pin-thread': 'pinnedThreads', 'pin-project': 'pinnedProjects', 'hide-project': 'hiddenProjects' }[body.type];
        next[key] = next[key].filter(id => id !== body.id);
        if (body.enabled) next[key].push(body.id);
      } else if (body.type === 'acknowledge') {
        if (!/^[a-f0-9]{24}$/.test(body.id || '')) throw new Error('INVALID_ID');
        if (body.enabled === false) delete next.acknowledgements[body.id];
        else next.acknowledgements[body.id] = new Date().toISOString();
      } else if (body.type === 'preferences') {
        if (body.instanceId != null) {
          if (!readRegistry(loc).instances.some(i => i.instanceId === body.instanceId)) throw new Error('INSTANCE_NOT_FOUND');
          if (!['OFF', 'HEADLESS'].includes(body.autoSimulation)) throw new Error('INVALID_AUTO_MODE');
          next.autoSimulations ||= {};
          next.autoSimulations[body.instanceId] = body.autoSimulation;
        }
        if (typeof body.notifications === 'boolean') next.notifications = body.notifications;
        if (Array.isArray(body.notificationTypes)) next.notificationTypes = body.notificationTypes.filter(t => ['failed', 'interrupted', 'blocked', 'review'].includes(t));
        if (!body.instanceId && ['OFF', 'HEADLESS'].includes(body.autoSimulation)) next.autoSimulation = body.autoSimulation;
      } else throw new Error('INVALID_OPERATION');
    });
    return { preferences: prefs };
  }
  const timer = setInterval(() => { if (Date.now() - lastScan >= 120000) refresh(); }, 120000);
  timer.unref();
  refresh();
  return { action, observe, tray() {
    const prefs = preferences(prefsPath);
    const threads = getThreads()?.threads || [];
    const attention = attentionItems(threads, readStore(storePath).tasks, prefs)
      .filter(item => !item.historical && !item.acknowledged);
    return { running: threads.filter(t => t.activity.state === 'running').length, attention,
      notifications: prefs.notifications, notificationTypes: prefs.notificationTypes };
  }, view() {
    const view = aggregate({ store: readStore(storePath), threadView: getThreads(),
      inventory: { ...inventory, refreshing: Boolean(child) }, prefs: preferences(prefsPath) });
    const store = readStore(storePath);
    view.capabilities = CAPABILITIES;
    view.services = inventory.services || [];
    view.coordination = coordinationView(getThreads()?.threads, store);
    view.results = readJson(resultsPath, { results: [] }).results;
    try { view.autoMode = readStatusPreferences(path.join(loc.configHome, 'codex-account-switcher', 'status-preferences.json')).autoMode; }
    catch { view.autoMode = 'UNKNOWN'; }
    for (const worktree of view.worktrees) worktree.disk = inventory.disk?.[worktree.id] || null;
    return view;
  }, close() { stopped = true; clearInterval(timer); child?.kill(); diskChild?.kill(); } };
}

module.exports = { PREF_DEFAULTS, readJson, writeJson, preferences, protectedWorktree, guardReservation,
  attentionItems, aggregate, createOperations };
