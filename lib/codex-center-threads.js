'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { locations, readRegistry, instanceNamespaces } = require('./codex-instances');
const { observerHealth } = require('./codex-turn-observer');
const { displayMetadata } = require('./codex-display-snapshots');
const { readStore, defaultStorePath } = require('./codex-center-store');

const MAX_THREADS_PER_INSTANCE = 1000;
const SQLITE_READER = String.raw`import json, sqlite3, sys
from pathlib import Path
database, limit = sys.argv[1], int(sys.argv[2])
try:
    db = sqlite3.connect(Path(database).as_uri() + '?mode=ro', uri=True, timeout=1.0)
    db.execute('pragma query_only=on')
    db.row_factory = sqlite3.Row
    tables = {r[0] for r in db.execute("select name from sqlite_master where type='table'")}
    if 'threads' not in tables:
        print(json.dumps({'available': False, 'rows': []}))
        raise SystemExit(0)
    columns = {r[1] for r in db.execute('pragma table_info(threads)')}
    pcols = {r[1] for r in db.execute('pragma table_info(projects)')} if 'projects' in tables else set()
    rcols = {r[1] for r in db.execute('pragma table_info(thread_read_receipts)')} if 'thread_read_receipts' in tables else set()
    def col(name, alias=None, default='null'):
        return ('t.' + name if name in columns else default) + (' as ' + alias if alias else '')
    def textcol(name, alias=None, size=300):
        value = 'substr(t.' + name + ',1,' + str(size) + ')' if name in columns else 'null'
        return value + ' as ' + (alias or name)
    selected = [col('id'), textcol('title'), textcol('name'), textcol('cwd', size=4096), textcol('git_branch', 'branch', 160),
                col('rollout_path', 'rolloutPath'),
                col('git_sha', 'sha'), col('updated_at_ms', 'updatedAtMs'),
                col('updated_at', 'updatedAt'), col('archived', default='0')]
    join_project = 'left join projects p on p.id=t.project_id' if 'project_id' in columns and 'projects' in tables else ''
    selected.append(('substr(p.name,1,200)' if join_project and 'name' in pcols else 'null') + ' as projectName')
    join_receipt = 'left join thread_read_receipts rr on rr.thread_id=t.id' if 'thread_read_receipts' in tables else ''
    if join_receipt and 'thread_id' in rcols:
        selected.append("case when rr.thread_id is null then 'no-receipt' else 'receipt-present' end as receiptSignal")
    else:
        selected.append("'receipt-unavailable' as receiptSignal")
    order = 't.updated_at_ms' if 'updated_at_ms' in columns else 't.updated_at' if 'updated_at' in columns else 't.id'
    query = 'select ' + ','.join(selected) + ' from threads t ' + join_project + ' ' + join_receipt + ' order by ' + order + ' desc limit ?'
    rows = [dict(row) for row in db.execute(query, (limit,))]
    home = Path(database).parent.resolve()
    for row in rows:
        value = row.pop('rolloutPath', None)
        try:
            target = Path(value).resolve()
            if target.is_relative_to(home / 'sessions') or target.is_relative_to(home / 'archived_sessions'):
                row['rolloutMtimeMs'] = target.stat().st_mtime_ns // 1000000
        except (OSError, TypeError, ValueError):
            pass
    print(json.dumps({'available': True, 'rows': rows}, ensure_ascii=False))
except Exception as error:
    print(json.dumps({'available': False, 'error': type(error).__name__, 'rows': []}))`;

function readJson(filename) {
  try { return JSON.parse(fs.readFileSync(filename, 'utf8')); } catch { return null; }
}

function readThreadDatabase(codexHome, limit = MAX_THREADS_PER_INSTANCE) {
  const filename = path.join(codexHome, 'state_5.sqlite');
  if (!fs.existsSync(filename)) return { available: false, error: 'DATABASE_MISSING', rows: [] };
  const result = spawnSync('python3', ['-c', SQLITE_READER, filename, String(limit)], {
    encoding: 'utf8', timeout: 5000, maxBuffer: 8 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (result.error || result.status !== 0) return { available: false, error: result.error?.code || 'SQLITE_READ_FAILED', rows: [] };
  try { return JSON.parse(result.stdout); } catch { return { available: false, error: 'SQLITE_RESULT_INVALID', rows: [] }; }
}

function threadActivity(threadId, state, health, nowMs = Date.now()) {
  const active = Object.values(state?.activeTurns || {}).find(turn => turn.threadId === threadId);
  if (active && !health.healthy) return { state: 'unknown', observedAtMs: health.heartbeatAtMs || null,
    source: 'rollout-observer', phase: 'unknown', detail: 'Observatörens signal är gammal. Aktuell aktivitet är okänd.' };
  if (active) {
    // A rollout file can change for unrelated reasons. Only a turn-bound
    // observer event may refresh the age of this turn.
    const observed = Math.max(active.observedAtMs || 0, active.startedAtMs || 0) || null;
    if (!Number.isFinite(observed) || nowMs - observed > 30 * 60 * 1000) {
      return { state: 'uncertain', observedAtMs: observed, source: 'rollout-observer', phase: 'unknown',
        detail: 'Senaste signalen för körningen är gammal. Slutstatus är okänd.' };
    }
    const types = active.evidence?.workItemTypes || [];
    const activity = types.some(type => ['commandexecution', 'localshellcall', 'mcptoolcall', 'functioncall', 'filechange'].includes(type))
      ? 'Verktygsanvändning observerad' : types.includes('agentmessage') ? 'Modellsvar observerat' : null;
    return { state: 'running', observedAtMs: observed, source: 'rollout-observer', phase: 'unknown',
      detail: activity ? activity + '. Nuvarande fas är okänd.' : 'Start observerad. Nuvarande fas är okänd.' };
  }
  const candidate = Object.values(state?.interruptedTurns || {}).find(turn => turn.threadId === threadId);
  if (candidate) return { state: 'interrupted', observedAtMs: candidate.observedAtMs || candidate.completedAtMs || null,
    source: 'rollout-observer', detail: candidate.errorKind || 'interrupted turn', verified: candidate.threadIdentityVerified === true };
  const terminals = (state?.terminalTurns || []).filter(turn => turn.threadId === threadId && turn.threadIdentityVerified === true)
    .sort((left, right) => Number(right.completedAtMs || 0) - Number(left.completedAtMs || 0));
  if (terminals.length) {
    const turn = terminals[0];
    const terminalState = turn.status === 'aborted' ? 'aborted' : turn.status === 'failed' && String(turn.errorKind || '').toLowerCase() === 'usagelimitexceeded' ? 'limited' : turn.status === 'failed' ? 'failed' :
      turn.status === 'completed' ? 'completed' : 'unknown';
    return { state: terminalState, observedAtMs: turn.completedAtMs || null, source: 'rollout-observer',
      detail: turn.errorKind || null, turnStatus: turn.status };
  }
  if (!health.healthy) return { state: 'unknown', observedAtMs: health.heartbeatAtMs,
    source: 'rollout-observer', detail: health.errorKind || 'Observatörens signal är gammal.' };
  return { state: 'unknown', observedAtMs: nowMs, source: 'rollout-observer',
    detail: 'Ingen tillförlitlig signal för aktuell aktivitet.' };
}

function projectForCwd(cwd, projects, worktrees) {
  if (!cwd || !path.isAbsolute(cwd)) return null;
  const normalized = path.resolve(cwd);
  const roots = [
    ...projects.map(project => ({ path: project.path, id: project.id, name: project.name, source: 'registered-project' })),
    ...worktrees.map(worktree => ({ path: worktree.path, id: worktree.projectId, name: worktree.projectName, source: 'registered-worktree' })),
  ].filter(root => normalized === root.path || normalized.startsWith(`${root.path}${path.sep}`))
    .sort((left, right) => right.path.length - left.path.length);
  return roots[0] ? { id: roots[0].id, name: roots[0].name, source: roots[0].source } : null;
}

function readThreads({ loc = locations(), storePath = defaultStorePath(), nowMs = Date.now(), limit = MAX_THREADS_PER_INSTANCE } = {}) {
  const registry = readRegistry(loc);
  const store = readStore(storePath);
  const threads = [];
  const instances = [];
  for (const instance of registry.instances) {
    const namespace = instanceNamespaces(instance);
    const eventPath = path.join(namespace.state, 'turn-events.json');
    const state = readJson(eventPath);
    const health = observerHealth(state, nowMs);
    const db = readThreadDatabase(instance.codexHome, limit);
    instances.push({ instanceId: instance.instanceId, available: db.available,
      observer: { ...health, statePath: eventPath } });
    const seen = new Set();
    for (const row of db.rows || []) {
      if (!row.id || seen.has(row.id)) continue;
      seen.add(row.id);
      const snapshot = state?.displaySnapshots?.[row.id] || null;
      const metadata = displayMetadata(snapshot, { threadTitle: row.name || row.title,
        cwd: row.cwd, projectName: row.projectName });
      const project = projectForCwd(metadata.cwd, store.projects, store.worktrees);
      const linkedTask = store.tasks.find(task => task.codexThreadIds.includes(row.id)) || null;
      const activity = threadActivity(row.id, state, { ...health, rolloutMtimeMs: row.rolloutMtimeMs }, nowMs);
      threads.push({ id: row.id, title: metadata.threadName || metadata.threadTitle || null,
        instanceId: instance.instanceId, instanceName: instance.displayName, desktopProjectName: row.projectName || null,
        project: project || (row.projectName ? { id: null, name: row.projectName, source: 'codex-database' } : null),
        cwd: metadata.cwd || null, branch: row.branch || null, head: row.sha || null,
        lastActivityAt: Number(row.updatedAtMs) || (Number(row.updatedAt) ? Number(row.updatedAt) * 1000 : null),
        archived: row.archived === 1 || row.archived === true,
        activity,
        readState: 'unknown', readStateSource: 'unverified-local-read-receipt',
        receiptAvailable: row.receiptSignal === 'receipt-present',
        task: linkedTask ? { id: linkedTask.id, title: linkedTask.title, status: linkedTask.status } : null,
      });
    }
    const observerOnly = [
      ...Object.values(state?.activeTurns || {}),
      ...Object.values(state?.interruptedTurns || {}),
      ...Object.values(state?.terminalTurns || []),
    ];
    for (const turn of observerOnly) {
      if (!turn.threadId || seen.has(turn.threadId)) continue;
      seen.add(turn.threadId);
      const snapshot = state?.displaySnapshots?.[turn.threadId] || null;
      const metadata = displayMetadata(snapshot, { threadTitle: turn.title });
      const activity = threadActivity(turn.threadId, state, health, nowMs);
      const linkedTask = store.tasks.find(task => task.codexThreadIds.includes(turn.threadId)) || null;
      const project = projectForCwd(metadata.cwd, store.projects, store.worktrees);
      threads.push({ id: turn.threadId, title: metadata.threadName || metadata.threadTitle || null,
        instanceId: instance.instanceId, instanceName: instance.displayName, project,
        cwd: metadata.cwd || null, branch: null, head: null,
        lastActivityAt: activity.observedAtMs || null, archived: null, activity,
        readState: 'unknown', readStateSource: 'unavailable', receiptAvailable: false,
        task: linkedTask ? { id: linkedTask.id, title: linkedTask.title, status: linkedTask.status } : null,
      });
    }
  }
  threads.sort((left, right) => Number(right.lastActivityAt || 0) - Number(left.lastActivityAt || 0));
  return { threads, instances, generatedAt: new Date(nowMs).toISOString(), readStateParity: 'unverified' };
}

module.exports = { MAX_THREADS_PER_INSTANCE, readThreadDatabase, threadActivity, projectForCwd, readThreads };
