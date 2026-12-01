'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { acquireOperationLock } = require('./codex-operation-lock');
const { locations, readRegistry: readInstances, instanceById, instanceNamespaces, stopInstance,
  startInstance, waitForRoot, runningInstances, deleteInstance } = require('./codex-instances');
const { verifyActiveAccountState, upstreamSelector } = require('./codex-account-state');
const { observerHealth } = require('./codex-turn-observer');

function poolPaths(loc = locations()) {
  const config = path.join(loc.configHome, 'codex-status', 'account-pool');
  const data = path.join(loc.dataHome, 'codex-status', 'account-pool');
  return { registry: path.join(config, 'registry.json'), snapshots: path.join(data, 'snapshots'),
    assignmentLock: path.join(config, 'assignment.lock'),
    accountLocks: path.join(config, 'account-locks'),
    provisioned: path.join(config, 'provisioned.json'),
    switchState: path.join(config, 'switch-state.json') };
}

function digest(buffer) { return crypto.createHash('sha256').update(buffer).digest('hex'); }
function snapshotPath(paths, key, generation = 1) {
  return path.join(paths.snapshots, `${digest(key).slice(0, 32)}-g${generation}.auth.json`);
}
function accountId(account) { return account.chatgpt_account_id || account.accountId; }
function accounts(registry) { return Array.isArray(registry.accounts) ? registry.accounts : Object.values(registry.accounts || {}); }
function readJson(filename) { return JSON.parse(fs.readFileSync(filename, 'utf8')); }
function atomicWrite(filename, data) {
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const temporary = `${filename}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try { fs.writeFileSync(temporary, data, { flag: 'wx', mode: 0o600 }); fs.renameSync(temporary, filename); }
  finally { try { fs.unlinkSync(temporary); } catch {} }
}
function atomicJson(filename, value) { atomicWrite(filename, `${JSON.stringify(value, null, 2)}\n`); }

function findSnapshot(codexHome, wantedId) {
  const directory = path.join(codexHome, 'accounts');
  const matches = fs.readdirSync(directory).filter(name => name.endsWith('.auth.json')).map(name => path.join(directory, name))
    .filter(filename => {
      try { return readJson(filename)?.tokens?.account_id === wantedId; } catch { return false; }
    });
  if (matches.length !== 1) throw new Error('POOL_SOURCE_SNAPSHOT_AMBIGUOUS');
  return matches[0];
}

function readPool(loc = locations()) {
  const paths = poolPaths(loc);
  if (!fs.existsSync(paths.registry)) return null;
  try {
    const registry = readJson(paths.registry);
    if (registry.version !== 1 || !Array.isArray(registry.accounts) ||
        Object.hasOwn(registry, 'activeAccountKey') || Object.hasOwn(registry, 'active_account_key')) {
      throw new Error('INVALID_ACCOUNT_POOL');
    }
    const keys = new Set();
    for (const account of registry.accounts) {
      if (!account.accountKey || !account.accountId || !Number.isSafeInteger(account.generation) ||
          account.generation < 1 || !account.credentialUpdatedAt || keys.has(account.accountKey) ||
          account.snapshotHash !== digest(fs.readFileSync(snapshotPath(paths, account.accountKey, account.generation)))) {
        throw new Error('INVALID_ACCOUNT_POOL');
      }
      keys.add(account.accountKey);
    }
    return registry;
  } catch (error) { throw new Error(`INVALID_ACCOUNT_POOL:${error.message}`); }
}

function migrateDefault(loc = locations(), env = process.env) {
  const paths = poolPaths(loc);
  const release = acquireOperationLock(paths.assignmentLock);
  try {
    const existing = readPool(loc);
    if (existing) return existing;
    const primary = instanceById(readInstances(loc, env), 'default');
    const source = readJson(path.join(primary.codexHome, 'accounts', 'registry.json'));
    const auth = readJson(path.join(primary.codexHome, 'auth.json'));
    const active = accounts(source).find(value => value.account_key === source.active_account_key);
    if (!active || auth?.tokens?.account_id !== accountId(active)) throw new Error('DEFAULT_ACTIVE_ACCOUNT_UNVERIFIED');
    const records = [];
    const pending = [];
    for (const account of accounts(source)) {
      if (!account.account_key || !accountId(account)) throw new Error('POOL_ACCOUNT_IDENTITY_INCOMPLETE');
      const sourceFile = findSnapshot(primary.codexHome, accountId(account));
      const bytes = fs.readFileSync(sourceFile);
      const target = snapshotPath(paths, account.account_key, 1);
      if (fs.existsSync(target)) {
        if (digest(fs.readFileSync(target)) !== digest(bytes)) throw new Error('POOL_MIGRATION_SNAPSHOT_CONFLICT');
      } else pending.push({ target, bytes });
      records.push({ accountKey: account.account_key, accountId: accountId(account),
        email: account.email || null, displayName: account.account_name || account.alias || account.email || account.account_key,
        alias: account.alias || null, generation: 1, credentialUpdatedAt: new Date().toISOString(),
        snapshotHash: digest(bytes) });
    }
    fs.mkdirSync(paths.snapshots, { recursive: true, mode: 0o700 });
    for (const item of pending) atomicWrite(item.target, item.bytes);
    const pool = { version: 1, accounts: records };
    atomicJson(paths.registry, pool);
    return pool;
  } finally { release(); }
}

function addPoolAccount(accountKey, loc = locations(), env = process.env) {
  const paths = poolPaths(loc);
  const releaseAssignment = acquireOperationLock(paths.assignmentLock);
  let releaseAccount;
  try {
    releaseAccount = acquireAccountLock(loc, accountKey);
    const pool = readPool(loc);
    if (!pool) throw new Error('ACCOUNT_POOL_NOT_MIGRATED');
    if (pool.accounts.some(value => value.accountKey === accountKey)) return pool;
    const primary = instanceById(readInstances(loc, env), 'default');
    const source = readJson(path.join(primary.codexHome, 'accounts', 'registry.json'));
    const account = accounts(source).find(value => value.account_key === accountKey);
    if (!account || !accountId(account)) throw new Error('POOL_ACCOUNT_IDENTITY_INCOMPLETE');
    const bytes = fs.readFileSync(findSnapshot(primary.codexHome, accountId(account)));
    atomicWrite(snapshotPath(paths, accountKey, 1), bytes);
    pool.accounts.push({ accountKey, accountId: accountId(account), email: account.email || null,
      displayName: account.account_name || account.alias || account.email || accountKey,
      alias: account.alias || null, generation: 1, credentialUpdatedAt: new Date().toISOString(),
      snapshotHash: digest(bytes) });
    atomicJson(paths.registry, pool);
    return pool;
  } finally { if (releaseAccount) releaseAccount(); releaseAssignment(); }
}

function assertAccountRemovable(accountKey, loc = locations(), env = process.env) {
  const pool = readPool(loc);
  if (!pool) throw new Error('ACCOUNT_POOL_NOT_MIGRATED');
  const holder = accountHolder(assignments(readInstances(loc, env), pool), accountKey, null);
  if (holder) throw new Error(`ACCOUNT_IN_USE_BY:${holder.displayName}`);
  if (!pool.accounts.some(value => value.accountKey === accountKey)) throw new Error('POOL_ACCOUNT_NOT_FOUND');
  return pool;
}

function removePoolAccountLocked(accountKey, loc = locations()) {
  const paths = poolPaths(loc);
  const pool = readPool(loc);
  if (!pool) throw new Error('ACCOUNT_POOL_NOT_MIGRATED');
  const member = pool.accounts.find(value => value.accountKey === accountKey);
  if (!member) throw new Error('POOL_ACCOUNT_NOT_FOUND');
  pool.accounts = pool.accounts.filter(value => value.accountKey !== accountKey);
  atomicJson(paths.registry, pool);
  for (let generation = 1; generation <= member.generation; generation++) {
    try { fs.unlinkSync(snapshotPath(paths, accountKey, generation)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function deleteInstanceWithAccounts(instanceId, confirmation, loc = locations(), env = process.env) {
  const release = acquireOperationLock(poolPaths(loc).assignmentLock);
  try {
    if (instanceId === 'default') throw new Error('DEFAULT_INSTANCE_CANNOT_BE_DELETED');
    if (confirmation !== `DELETE ${instanceId}`) throw new Error('INSTANCE_DELETE_CONFIRMATION_REQUIRED');
    const pool = readPool(loc);
    const state = readProvisioned(loc);
    const deleted = deleteInstance(instanceId, confirmation, loc, env, null, instance => {
      if (!pool) return;
      const active = instanceActive(instance, pool);
      let changed = false;
      for (const [key, provision] of Object.entries(state.instances[instanceId] || {})) {
        const member = pool.accounts.find(value => value.accountKey === key);
        if (!member) continue;
        let stale = provision.stale === true || provision.generation !== member.generation;
        try { stale ||= digest(fs.readFileSync(findSnapshot(instance.codexHome, member.accountId))) !== member.snapshotHash; }
        catch { stale = true; }
        if (active?.accountKey === key) {
          try { stale ||= digest(fs.readFileSync(path.join(instance.codexHome, 'auth.json'))) !== member.snapshotHash; }
          catch { stale = true; }
        }
        if (stale && !member.needsRepair) { member.needsRepair = true; changed = true; }
      }
      if (changed) atomicJson(poolPaths(loc).registry, pool);
    });
    delete state.instances[instanceId];
    writeProvisioned(loc, state);
    return deleted;
  } finally { release(); }
}

function instanceActive(instance, pool = null) {
  const authPath = path.join(instance.codexHome, 'auth.json');
  const registryPath = path.join(instance.codexHome, 'accounts', 'registry.json');
  if (!fs.existsSync(authPath) && !fs.existsSync(registryPath)) return null;
  if (!fs.existsSync(authPath) && fs.existsSync(registryPath) && readJson(registryPath).active_account_key == null) return null;
  if (!fs.existsSync(authPath) || !fs.existsSync(registryPath)) throw new Error(`INSTANCE_AUTH_INCOMPLETE:${instance.instanceId}`);
  const registry = readJson(registryPath);
  const auth = readJson(authPath);
  const key = registry.active_account_key;
  const entry = accounts(registry).find(value => value.account_key === key);
  if (!entry || !accountId(entry)) throw new Error(`INSTANCE_ACTIVE_ACCOUNT_UNVERIFIED:${instance.instanceId}`);
  const result = verifyActiveAccountState({ registry, globalAuth: auth,
    expectedAccountId: accountId(entry), expectedAccountKey: key });
  if (!result.ok) throw new Error(`INSTANCE_ACTIVE_ACCOUNT_UNVERIFIED:${instance.instanceId}`);
  if (pool) {
    const member = pool.accounts.find(value => value.accountKey === key && value.accountId === accountId(entry));
    if (!member) throw new Error(`INSTANCE_ACCOUNT_NOT_IN_POOL:${instance.instanceId}`);
  }
  return { accountKey: key, accountId: accountId(entry) };
}

function assignments(instances, pool) {
  return instances.instances.map(instance => ({ instance, active: instanceActive(instance, pool) }));
}

function accountHolder(items, key, exceptId) {
  return items.find(item => item.instance.instanceId !== exceptId && item.active?.accountKey === key)?.instance || null;
}

function assertCredentialAvailable(accountKey, instanceId, registry, pool, loc = locations()) {
  const target = pool.accounts.find(value => value.accountKey === accountKey);
  if (!target) throw new Error('POOL_ACCOUNT_NOT_FOUND');
  if (target.needsRepair) throw new Error('POOL_CREDENTIAL_REPAIR_REQUIRED');
  const holder = accountHolder(assignments(registry, pool), accountKey, instanceId);
  if (holder) throw new Error(`ACCOUNT_IN_USE_BY:${holder.displayName}`);
  // A target is imported from the verified pool generation. Inactive copies
  // elsewhere are stale state, never a precondition for switching this home.
  const snapshot = snapshotPath(poolPaths(loc), accountKey, target.generation);
  let bytes;
  try { bytes = fs.readFileSync(snapshot); }
  catch { throw new Error('POOL_SNAPSHOT_UNVERIFIED'); }
  if (digest(bytes) !== target.snapshotHash) throw new Error('POOL_SNAPSHOT_UNVERIFIED');
  try {
    if (JSON.parse(bytes)?.tokens?.account_id !== target.accountId) throw new Error('POOL_SNAPSHOT_UNVERIFIED');
  } catch { throw new Error('POOL_SNAPSHOT_UNVERIFIED'); }
  return target;
}

function readProvisioned(loc = locations()) {
  try { const value = readJson(poolPaths(loc).provisioned); return value.version === 1 ? value : { version: 1, instances: {} }; }
  catch (error) { if (error.code === 'ENOENT') return { version: 1, instances: {} }; throw error; }
}
function writeProvisioned(loc, value) { atomicJson(poolPaths(loc).provisioned, value); }

function activeCredentialState(instance, active, pool, loc = locations()) {
  if (!active) return null;
  const member = pool.accounts.find(value => value.accountKey === active.accountKey);
  if (!member) throw new Error('INSTANCE_ACCOUNT_NOT_IN_POOL');
  const recorded = readProvisioned(loc).instances[instance.instanceId]?.[active.accountKey];
  let authHash, localHash;
  try {
    authHash = digest(fs.readFileSync(path.join(instance.codexHome, 'auth.json')));
    localHash = digest(fs.readFileSync(findSnapshot(instance.codexHome, member.accountId)));
  } catch { return { kind: 'ambiguous', stale: true, poolGeneration: member.generation }; }
  const poolHash = member.snapshotHash;
  let kind = 'current';
  if (authHash === poolHash && localHash !== poolHash) kind = 'local-snapshot-behind-active';
  else if (authHash !== poolHash) {
    if (recorded?.generation === member.generation && recorded?.stale !== true) {
      kind = 'local-auth-unpublished';
    } else if ((!recorded || recorded.generation < member.generation) && authHash === localHash) {
      try {
        const generations = recorded ? [recorded.generation] :
          Array.from({ length: member.generation - 1 }, (_, index) => index + 1);
        kind = generations.some(generation =>
          digest(fs.readFileSync(snapshotPath(poolPaths(loc), active.accountKey, generation))) === authHash)
          ? 'instance-behind-pool' : 'ambiguous';
      } catch { kind = 'ambiguous'; }
    } else kind = 'ambiguous';
  }
  return { kind, stale: kind !== 'current', generation: recorded?.generation || null,
    poolGeneration: member.generation };
}

function assertRestartSafe(instance) {
  const eventsPath = path.join(instanceNamespaces(instance).state, 'turn-events.json');
  let events;
  try { events = readJson(eventsPath); }
  catch { throw new Error(`INSTANCE_TURNS_UNVERIFIED_STOP_FIRST:${instance.displayName}`); }
  if (!observerHealth(events).healthy) throw new Error(`INSTANCE_TURNS_UNVERIFIED_STOP_FIRST:${instance.displayName}`);
  if (Object.keys(events.activeTurns || {}).length) throw new Error(`INSTANCE_ACTIVE_TURNS:${instance.displayName}`);
}

function recordRelease(instanceId, loc = locations(), env = process.env) {
  const pool = readPool(loc);
  if (!pool) throw new Error('ACCOUNT_POOL_NOT_MIGRATED');
  const instance = instanceById(readInstances(loc, env), instanceId);
  const active = instanceActive(instance, pool);
  if (!active) return null;
  const member = pool.accounts.find(value => value.accountKey === active.accountKey);
  const state = readProvisioned(loc);
  state.instances[instanceId] ||= {};
  const old = state.instances[instanceId][active.accountKey];
  const classification = activeCredentialState(instance, active, pool, loc);
  state.instances[instanceId][active.accountKey] = { generation: old?.generation || member.generation,
    stale: classification.kind === 'instance-behind-pool',
    at: new Date().toISOString() };
  writeProvisioned(loc, state);
  return state.instances[instanceId][active.accountKey];
}

function acquireAccountLock(loc, accountKey) {
  const paths = poolPaths(loc);
  return acquireOperationLock(accountLockPath(loc, accountKey));
}

function accountLockPath(loc, accountKey) {
  return path.join(poolPaths(loc).accountLocks, `${digest(accountKey).slice(0, 32)}.lock`);
}

function updateCredentialLocked(accountKey, sourceFile, loc = locations(), { verified = false } = {}) {
  if (verified !== true) throw new Error('POOL_CREDENTIAL_UPDATE_NOT_VERIFIED');
  const paths = poolPaths(loc);
  const pool = readPool(loc);
  if (!pool) throw new Error('ACCOUNT_POOL_NOT_MIGRATED');
  const member = pool.accounts.find(value => value.accountKey === accountKey);
  if (!member) throw new Error('POOL_ACCOUNT_NOT_FOUND');
  const bytes = fs.readFileSync(sourceFile);
  if (JSON.parse(bytes)?.tokens?.account_id !== member.accountId) throw new Error('POOL_CREDENTIAL_IDENTITY_MISMATCH');
  const hash = digest(bytes);
  if (hash === member.snapshotHash) {
    if (member.needsRepair) { delete member.needsRepair; atomicJson(paths.registry, pool); }
    return member;
  }
  const next = member.generation + 1;
  atomicWrite(snapshotPath(paths, accountKey, next), bytes);
  if (digest(fs.readFileSync(snapshotPath(paths, accountKey, next))) !== hash) {
    throw new Error('POOL_SNAPSHOT_POSTCONDITION_FAILED');
  }
  member.generation = next;
  member.snapshotHash = hash;
  member.credentialUpdatedAt = new Date().toISOString();
  delete member.needsRepair;
  atomicJson(paths.registry, pool);
  return member;
}

function updateCredential(accountKey, sourceFile, loc = locations(), options = {}) {
  const releaseAssignment = acquireOperationLock(poolPaths(loc).assignmentLock);
  let releaseAccount;
  try {
    releaseAccount = acquireAccountLock(loc, accountKey);
    return updateCredentialLocked(accountKey, sourceFile, loc, options);
  } finally { if (releaseAccount) releaseAccount(); releaseAssignment(); }
}

async function verifyCredentialWithServer(auth, accountId) {
  const token = auth?.tokens?.access_token;
  if (typeof token !== 'string' || !token) return false;
  try {
    const response = await fetch('https://chatgpt.com/backend-api/wham/usage', {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}`,
        'ChatGPT-Account-Id': accountId }, signal: AbortSignal.timeout(10000),
    });
    return response.status === 200 && !!(await response.json()) && response.headers.get('content-type')?.includes('json');
  } catch { return false; }
}

function publishVerifiedCredentialLocked(pool, member, bytes, loc, registry, instanceId) {
  const hash = digest(bytes);
  const previousGeneration = member.generation;
  const next = previousGeneration + 1;
  const target = snapshotPath(poolPaths(loc), member.accountKey, next);
  atomicWrite(target, bytes);
  if (digest(fs.readFileSync(target)) !== hash) throw new Error('POOL_SNAPSHOT_POSTCONDITION_FAILED');
  member.generation = next;
  member.snapshotHash = hash;
  member.credentialUpdatedAt = new Date().toISOString();
  delete member.needsRepair;
  atomicJson(poolPaths(loc).registry, pool);
  if (readPool(loc).accounts.find(item => item.accountKey === member.accountKey)?.snapshotHash !== hash) {
    throw new Error('POOL_CREDENTIAL_POSTCONDITION_FAILED');
  }
  const state = readProvisioned(loc);
  state.instances[instanceId] ||= {};
  state.instances[instanceId][member.accountKey] = { generation: next, stale: false,
    at: new Date().toISOString() };
  for (const other of registry.instances.filter(item => item.instanceId !== instanceId)) {
    try {
      const local = findSnapshot(other.codexHome, member.accountId);
      if (digest(fs.readFileSync(local)) === hash) continue;
      const ownership = state.instances[other.instanceId]?.[member.accountKey];
      state.instances[other.instanceId] ||= {};
      state.instances[other.instanceId][member.accountKey] = {
        generation: ownership?.generation || null, stale: true,
        at: new Date().toISOString(),
      };
    } catch { /* Unverified peer remains untrusted. */ }
  }
  writeProvisioned(loc, state);
  return next;
}

async function reconcileActive(instanceId, loc = locations(), env = process.env,
  { verify = verifyCredentialWithServer, beforeLock = null, processSnapshot = null } = {}) {
  const registry = readInstances(loc, env);
  const instance = instanceById(registry, instanceId);
  const initialPool = readPool(loc);
  if (!initialPool) throw new Error('ACCOUNT_POOL_NOT_MIGRATED');
  const initial = instanceActive(instance, initialPool);
  if (!initial) throw new Error('INSTANCE_NOT_SIGNED_IN');
  const observedMember = initialPool.accounts.find(item => item.accountKey === initial.accountKey);
  const observed = { generation: observedMember.generation, hash: observedMember.snapshotHash };
  if (beforeLock) await beforeLock();
  const releaseAssignment = acquireOperationLock(poolPaths(loc).assignmentLock);
  let releaseAccount;
  try {
    releaseAccount = acquireAccountLock(loc, initial.accountKey);
    const pool = readPool(loc);
    const member = pool.accounts.find(item => item.accountKey === initial.accountKey);
    if (!member || member.accountId !== initial.accountId ||
        member.generation !== observed.generation || member.snapshotHash !== observed.hash) {
      throw new Error('POOL_CREDENTIAL_CHANGED_DURING_RECONCILIATION');
    }
    const active = instanceActive(instance, pool);
    if (active?.accountKey !== initial.accountKey || active.accountId !== initial.accountId) {
      throw new Error('INSTANCE_ACCOUNT_CHANGED');
    }
    const running = runningInstances(registry, processSnapshot || undefined)
      .find(item => item.instanceId === instanceId);
    if (running.processCount && (!running.roots.length ||
        running.verifiedRoots.length !== running.roots.length)) {
      throw new Error('INSTANCE_HOME_UNVERIFIED');
    }
    if (running.roots.length > 1) throw new Error('INSTANCE_ROOT_AMBIGUOUS');
    const classification = activeCredentialState(instance, active, pool, loc);
    if (classification.kind === 'current') return { unchanged: true, classification };
    if (!['local-auth-unpublished', 'ambiguous'].includes(classification.kind)) {
      throw new Error(`CREDENTIAL_RECONCILIATION_${classification.kind.toUpperCase().replaceAll('-', '_')}`);
    }
    const authPath = path.join(instance.codexHome, 'auth.json');
    const bytes = fs.readFileSync(authPath);
    const candidate = JSON.parse(bytes);
    if (candidate?.tokens?.account_id !== member.accountId ||
        !(await verify(candidate, member.accountId))) throw new Error('LOCAL_CREDENTIAL_NOT_VERIFIED');
    if (digest(fs.readFileSync(authPath)) !== digest(bytes) ||
        instanceActive(instance, pool).accountKey !== active.accountKey) {
      throw new Error('INSTANCE_CREDENTIAL_CHANGED_DURING_RECONCILIATION');
    }
    const fresh = readPool(loc).accounts.find(item => item.accountKey === member.accountKey);
    if (fresh.generation !== observed.generation || fresh.snapshotHash !== observed.hash) {
      throw new Error('POOL_CREDENTIAL_CHANGED_DURING_RECONCILIATION');
    }
    const next = publishVerifiedCredentialLocked(pool, member, bytes, loc, registry, instanceId);
    return { unchanged: false, generation: next,
      classification: activeCredentialState(instance, active, readPool(loc), loc) };
  } finally { if (releaseAccount) releaseAccount(); releaseAssignment(); }
}

function runAuth(command, args, home, loc, run = spawnSync) {
  const root = path.dirname(home);
  const secondary = home !== instanceById(readInstances(loc), 'default').codexHome;
  const isolation = secondary ? { HOME: root,
    XDG_CONFIG_HOME: path.join(root, 'auth-xdg-config'), XDG_CACHE_HOME: path.join(root, 'auth-xdg-cache'),
    XDG_DATA_HOME: path.join(root, 'auth-xdg-data') } : {};
  const result = run(command, args, { env: { ...process.env, ...isolation, CODEX_HOME: home,
    CODEX_AUTH_SKIP_SERVICE_RECONCILE: '1',
    CODEX_AUTH_DISABLE_BACKGROUND_ACCOUNT_NAME_REFRESH: '1' }, stdio: 'ignore', timeout: 60000 });
  if (result.error || result.status !== 0) throw new Error(`INSTANCE_AUTH_${args[0].toUpperCase()}_FAILED`);
}

function authFiles(home) {
  const directory = path.join(home, 'accounts');
  return [path.join(home, 'auth.json'), path.join(directory, 'registry.json'),
    ...(fs.existsSync(directory) ? fs.readdirSync(directory).filter(name => name.endsWith('.auth.json'))
      .map(name => path.join(directory, name)) : [])];
}

function captureAuth(home) {
  return new Map(authFiles(home).filter(filename => fs.existsSync(filename))
    .map(filename => [filename, fs.readFileSync(filename)]));
}

function restoreAuth(home, before) {
  for (const filename of authFiles(home)) {
    if (!before.has(filename)) fs.rmSync(filename, { force: true });
  }
  for (const [filename, bytes] of before) atomicWrite(filename, bytes);
}

async function provisionAccount(instanceId, accountKey, loc = locations(), env = process.env,
  { authBin = 'codex-auth', run = spawnSync, stop = stopInstance,
    start = startInstance, wait = waitForRoot, processSnapshot = null,
    reprovision = false, assertSafe = assertRestartSafe,
    verify = verifyCredentialWithServer } = {}) {
  const paths = poolPaths(loc);
  let releaseAssignment;
  let releaseAccount;
  let authBefore = null;
  let restoreHome = null;
  let wasRunning = false;
  let stopped = false;
  let launchAttempted = false;
  let provisionedBefore = null;
  const publish = (phase, extra = {}) => atomicJson(paths.switchState, {
    version: 1, instanceId, phase, accountKey, updatedAtMs: Date.now(), ...extra,
  });
  try {
    releaseAssignment = acquireOperationLock(paths.assignmentLock);
    const pool = readPool(loc);
    if (!pool) throw new Error('ACCOUNT_POOL_NOT_MIGRATED');
    releaseAccount = acquireAccountLock(loc, accountKey);
    const registry = readInstances(loc, env);
    const instance = instanceById(registry, instanceId);
    if (!instance.enabled) throw new Error('INSTANCE_DISABLED');
    const current = assignments(registry, pool);
    const localActive = current.find(value => value.instance.instanceId === instanceId).active;
    if (reprovision && localActive?.accountKey !== accountKey) throw new Error('INSTANCE_ACCOUNT_CHANGED');
    const target = reprovision ? pool.accounts.find(value => value.accountKey === accountKey) :
      assertCredentialAvailable(accountKey, instanceId, registry, pool, loc);
    if (!target) throw new Error('POOL_ACCOUNT_NOT_FOUND');
    if (target.needsRepair) throw new Error('POOL_CREDENTIAL_REPAIR_REQUIRED');
    if (reprovision && accountHolder(current, accountKey, instanceId)) throw new Error('ACCOUNT_IN_USE_BY_ANOTHER_INSTANCE');
    if (reprovision && localActive?.accountKey === accountKey) {
      const kind = activeCredentialState(instance, localActive, pool, loc).kind;
      if (kind !== 'current' && kind !== 'instance-behind-pool') {
        throw new Error(`CREDENTIAL_RECONCILIATION_${kind.toUpperCase().replaceAll('-', '_')}`);
      }
    }
    if (localActive?.accountKey === accountKey &&
        (!reprovision || !activeCredentialState(instance, localActive, pool, loc).stale)) {
      return { unchanged: true, instance, account: target };
    }
    const prior = localActive;
    const running = runningInstances(registry, processSnapshot || undefined).find(value => value.instanceId === instanceId);
    if (running.processCount && (!running.roots.length ||
        running.verifiedRoots.length !== running.roots.length)) throw new Error('INSTANCE_HOME_UNVERIFIED');
    if (running.roots.length > 1) throw new Error('INSTANCE_ROOT_AMBIGUOUS');
    wasRunning = running.roots.length > 0;
    if (wasRunning && reprovision) assertSafe(instance);
    publish('preparing', { instanceName: instance.displayName, sourceAccountKey: prior?.accountKey || null,
      targetAccountId: target.accountId });
    if (wasRunning) { await stop(instanceId, loc, env); stopped = true; }
    if (reprovision && localActive?.accountKey === accountKey &&
        activeCredentialState(instance, instanceActive(instance, pool), pool, loc).kind !== 'instance-behind-pool') {
      throw new Error('CREDENTIAL_RECONCILIATION_REQUIRED');
    }
    provisionedBefore = readProvisioned(loc);
    if (prior && !reprovision) recordRelease(instanceId, loc, env);
    const provisioned = readProvisioned(loc);
    const snap = snapshotPath(paths, accountKey, target.generation);
    const bytes = fs.readFileSync(snap);
    if (digest(bytes) !== target.snapshotHash || readJson(snap)?.tokens?.account_id !== target.accountId) {
      throw new Error('POOL_SNAPSHOT_UNVERIFIED');
    }
    const localRegistryPath = path.join(instance.codexHome, 'accounts', 'registry.json');
    restoreHome = instance.codexHome;
    authBefore = captureAuth(restoreHome);
    publish('switching', { instanceName: instance.displayName, sourceAccountKey: prior?.accountKey || null,
      targetAccountId: target.accountId });
    runAuth(authBin, ['import', snap], instance.codexHome, loc, run);
    const imported = readJson(localRegistryPath);
    const importedTarget = accounts(imported).find(value => value.account_key === accountKey && accountId(value) === target.accountId);
    if (!importedTarget) throw new Error('INSTANCE_IMPORT_POSTCONDITION_FAILED');
    const selector = upstreamSelector(imported, accountKey);
    runAuth(authBin, ['switch', selector], instance.codexHome, loc, run);
    publish('verifying', { instanceName: instance.displayName, sourceAccountKey: prior?.accountKey || null,
      targetAccountId: target.accountId });
    const verified = instanceActive(instance, pool);
    if (verified?.accountKey !== accountKey || verified.accountId !== target.accountId) throw new Error('INSTANCE_SWITCH_POSTCONDITION_FAILED');
    const activeBytes = fs.readFileSync(path.join(instance.codexHome, 'auth.json'));
    let appliedGeneration = target.generation;
    let promoted = false;
    if (digest(activeBytes) !== target.snapshotHash) {
      if (JSON.parse(activeBytes)?.tokens?.account_id !== target.accountId ||
          !(await verify(JSON.parse(activeBytes), target.accountId)) ||
          digest(fs.readFileSync(path.join(instance.codexHome, 'auth.json'))) !== digest(activeBytes) ||
          instanceActive(instance, pool).accountKey !== accountKey) {
        throw new Error('INSTANCE_CREDENTIAL_GENERATION_UNVERIFIED');
      }
      const fresh = readPool(loc).accounts.find(item => item.accountKey === accountKey);
      if (fresh.generation !== target.generation || fresh.snapshotHash !== target.snapshotHash) {
        throw new Error('POOL_CREDENTIAL_CHANGED_DURING_RECONCILIATION');
      }
      appliedGeneration = publishVerifiedCredentialLocked(pool, target, activeBytes, loc, registry, instanceId);
      promoted = true;
    }
    const finalProvisioned = promoted ? readProvisioned(loc) : provisioned;
    finalProvisioned.instances[instanceId] ||= {};
    finalProvisioned.instances[instanceId][accountKey] = { generation: appliedGeneration, stale: false,
      at: new Date().toISOString() };
    writeProvisioned(loc, finalProvisioned);
    if (wasRunning) { launchAttempted = true; const launch = start(instanceId, loc, env); await wait(launch.record); }
    publish('completed', { instanceName: instance.displayName, targetAccountId: target.accountId });
    return { unchanged: false, instance, account: target, prior };
  } catch (error) {
    if (authBefore && !launchAttempted) {
      try { restoreAuth(restoreHome, authBefore); }
      catch (rollbackError) { error = new AggregateError([error, rollbackError], 'INSTANCE_AUTH_ROLLBACK_FAILED'); }
    }
    if (provisionedBefore && !launchAttempted) {
      try { writeProvisioned(loc, provisionedBefore); }
      catch (rollbackError) { error = new AggregateError([error, rollbackError], 'INSTANCE_PROVISIONED_ROLLBACK_FAILED'); }
    }
    if (wasRunning && stopped && !launchAttempted) {
      try { const launch = start(instanceId, loc, env); await wait(launch.record); }
      catch (restartError) { error = new AggregateError([error, restartError], 'INSTANCE_RESTART_AFTER_FAILURE_FAILED'); }
    }
    if (releaseAssignment) publish('failed', { errorKind: error.message });
    throw error;
  } finally { if (releaseAccount) releaseAccount(); if (releaseAssignment) releaseAssignment(); }
}

async function swapAccounts(firstId, secondId, loc = locations(), env = process.env,
  { authBin = 'codex-auth', run = spawnSync, stop = stopInstance,
    start = startInstance, wait = waitForRoot, processSnapshot = null,
    assertSafe = assertRestartSafe, verify = verifyCredentialWithServer } = {}) {
  if (!firstId || !secondId || firstId === secondId) throw new Error('INSTANCE_SWAP_REQUIRES_TWO_INSTANCES');
  const paths = poolPaths(loc);
  const releases = [];
  const stopped = new Set();
  const launched = new Set();
  const before = new Map();
  let priorProvisioned = null;
  let temporary = null;
  let committed = false;
  const publish = (phase, extra = {}) => atomicJson(paths.switchState, {
    version: 1, instanceId: firstId, peerInstanceId: secondId, phase,
    operation: 'swap', updatedAtMs: Date.now(), ...extra,
  });
  try {
    releases.push(acquireOperationLock(paths.assignmentLock));
    const registry = readInstances(loc, env);
    const instances = [instanceById(registry, firstId), instanceById(registry, secondId)];
    if (instances.some(instance => !instance.enabled)) throw new Error('INSTANCE_DISABLED');
    let homes;
    try { homes = instances.map(instance => fs.realpathSync(instance.codexHome)); }
    catch { throw new Error('INSTANCE_HOME_UNVERIFIED'); }
    if (homes[0] === homes[1]) throw new Error('INSTANCE_HOME_UNVERIFIED');
    const pool = readPool(loc);
    if (!pool) throw new Error('ACCOUNT_POOL_NOT_MIGRATED');
    const active = instances.map(instance => instanceActive(instance, pool));
    if (active.some(value => !value) || active[0].accountKey === active[1].accountKey) {
      throw new Error('INSTANCE_SWAP_ASSIGNMENTS_UNVERIFIED');
    }
    const members = active.map(value => pool.accounts.find(member =>
      member.accountKey === value.accountKey && member.accountId === value.accountId));
    if (members.some(value => !value)) throw new Error('INSTANCE_SWAP_ASSIGNMENTS_UNVERIFIED');
    for (const key of active.map(value => value.accountKey).sort()) releases.push(acquireAccountLock(loc, key));
    const current = assignments(registry, pool);
    for (const [index, value] of active.entries()) {
      if (accountHolder(current, value.accountKey, instances[index].instanceId)) {
        throw new Error('INSTANCE_SWAP_ASSIGNMENTS_UNVERIFIED');
      }
    }
    const running = runningInstances(registry, processSnapshot || undefined);
    for (const instance of instances) {
      const state = running.find(value => value.instanceId === instance.instanceId);
      if (state.processCount && (!state.roots.length || state.verifiedRoots.length !== state.roots.length)) {
        throw new Error('INSTANCE_HOME_UNVERIFIED');
      }
      if (state.roots.length > 1) throw new Error('INSTANCE_ROOT_AMBIGUOUS');
      if (state.roots.length) assertSafe(instance);
    }
    publish('preparing', { instanceName: instances[0].displayName,
      peerInstanceName: instances[1].displayName });
    for (const instance of instances) {
      if (running.find(value => value.instanceId === instance.instanceId).roots.length) {
        await stop(instance.instanceId, loc, env);
        stopped.add(instance.instanceId);
      }
    }
    priorProvisioned = readProvisioned(loc);
    for (const instance of instances) before.set(instance.instanceId, captureAuth(instance.codexHome));
    const source = [];
    for (const [index, instance] of instances.entries()) {
      const unchanged = instanceActive(instance, pool);
      if (unchanged?.accountKey !== active[index].accountKey || unchanged.accountId !== active[index].accountId) {
        throw new Error('INSTANCE_ACCOUNT_CHANGED');
      }
      const filename = path.join(instance.codexHome, 'auth.json');
      const bytes = fs.readFileSync(filename);
      if (readJson(filename)?.tokens?.account_id !== active[index].accountId ||
          !(await verify(JSON.parse(bytes), active[index].accountId)) ||
          digest(fs.readFileSync(filename)) !== digest(bytes)) {
        throw new Error('INSTANCE_SOURCE_CREDENTIAL_UNVERIFIED');
      }
      source.push(bytes);
    }
    const freshPool = readPool(loc);
    if (members.some((member, index) => {
      const fresh = freshPool.accounts.find(value => value.accountKey === member.accountKey);
      return fresh?.generation !== member.generation || fresh.snapshotHash !== member.snapshotHash;
    })) throw new Error('POOL_CREDENTIAL_CHANGED_DURING_SWAP');
    fs.mkdirSync(path.join(loc.cacheHome, 'codex-status'), { recursive: true, mode: 0o700 });
    temporary = fs.mkdtempSync(path.join(loc.cacheHome, 'codex-status', 'swap-'));
    fs.chmodSync(temporary, 0o700);
    const files = source.map((bytes, index) => {
      const filename = path.join(temporary, `${index}.auth.json`);
      fs.writeFileSync(filename, bytes, { flag: 'wx', mode: 0o600 });
      return filename;
    });
    publish('switching', { instanceName: instances[0].displayName,
      peerInstanceName: instances[1].displayName });
    const targets = [1, 0];
    for (const [index, instance] of instances.entries()) {
      const targetIndex = targets[index];
      runAuth(authBin, ['import', files[targetIndex]], instance.codexHome, loc, run);
      const imported = readJson(path.join(instance.codexHome, 'accounts', 'registry.json'));
      if (!accounts(imported).some(value => value.account_key === active[targetIndex].accountKey &&
          accountId(value) === active[targetIndex].accountId)) throw new Error('INSTANCE_IMPORT_POSTCONDITION_FAILED');
      runAuth(authBin, ['switch', upstreamSelector(imported, active[targetIndex].accountKey)],
        instance.codexHome, loc, run);
    }
    publish('verifying');
    const finalBytes = [];
    for (const [index, instance] of instances.entries()) {
      const target = active[targets[index]];
      const selected = instanceActive(instance, pool);
      const filename = path.join(instance.codexHome, 'auth.json');
      const bytes = fs.readFileSync(filename);
      if (selected?.accountKey !== target.accountKey || selected.accountId !== target.accountId ||
          JSON.parse(bytes)?.tokens?.account_id !== target.accountId ||
          !(await verify(JSON.parse(bytes), target.accountId)) ||
          digest(fs.readFileSync(filename)) !== digest(bytes)) {
        throw new Error('INSTANCE_SWAP_POSTCONDITION_FAILED');
      }
      findSnapshot(instance.codexHome, target.accountId);
      finalBytes.push(bytes);
    }
    if (members.some(member => {
      const fresh = readPool(loc).accounts.find(value => value.accountKey === member.accountKey);
      return fresh?.generation !== member.generation || fresh.snapshotHash !== member.snapshotHash;
    })) throw new Error('POOL_CREDENTIAL_CHANGED_DURING_SWAP');
    committed = true;
    for (const [index, instance] of instances.entries()) {
      const member = members[targets[index]];
      const bytes = finalBytes[index];
      if (digest(bytes) !== member.snapshotHash || member.needsRepair) {
        publishVerifiedCredentialLocked(pool, member, bytes, loc, registry, instance.instanceId);
      }
    }
    const state = readProvisioned(loc);
    for (const [index, instance] of instances.entries()) {
      const member = members[targets[index]];
      state.instances[instance.instanceId] ||= {};
      state.instances[instance.instanceId][member.accountKey] = { generation: member.generation, stale: false,
        at: new Date().toISOString() };
    }
    writeProvisioned(loc, state);
    for (const instance of instances) {
      if (!stopped.has(instance.instanceId)) continue;
      launched.add(instance.instanceId);
      const launch = start(instance.instanceId, loc, env);
      await wait(launch.record);
    }
    publish('completed', { instanceName: instances[0].displayName,
      peerInstanceName: instances[1].displayName });
    return { first: active[1], second: active[0] };
  } catch (error) {
    if (!committed) {
      for (const instanceId of [firstId, secondId]) {
        const original = before.get(instanceId);
        if (!original) continue;
        try { restoreAuth(instanceById(readInstances(loc, env), instanceId).codexHome, original); }
        catch (rollbackError) { error = new AggregateError([error, rollbackError], 'INSTANCE_SWAP_ROLLBACK_FAILED'); }
      }
      if (priorProvisioned) {
        try { writeProvisioned(loc, priorProvisioned); }
        catch (rollbackError) { error = new AggregateError([error, rollbackError], 'INSTANCE_SWAP_ROLLBACK_FAILED'); }
      }
    }
    for (const instanceId of stopped) {
      if (launched.has(instanceId)) continue;
      try { launched.add(instanceId); const launch = start(instanceId, loc, env); await wait(launch.record); }
      catch (restartError) { error = new AggregateError([error, restartError], 'INSTANCE_SWAP_RESTART_FAILED'); }
    }
    if (releases.length) publish('failed', { errorKind: error.message });
    throw error;
  } finally {
    if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
    for (const release of releases.reverse()) release();
  }
}

function reprovisionActive(instanceId, loc = locations(), env = process.env, options = {}) {
  const pool = readPool(loc);
  if (!pool) throw new Error('ACCOUNT_POOL_NOT_MIGRATED');
  const instance = instanceById(readInstances(loc, env), instanceId);
  const active = instanceActive(instance, pool);
  if (!active) throw new Error('INSTANCE_NOT_SIGNED_IN');
  return provisionAccount(instanceId, active.accountKey, loc, env, { ...options, reprovision: true });
}

function readSwitchState(loc = locations()) {
  try { const state = readJson(poolPaths(loc).switchState);
    return Date.now() - Number(state.updatedAtMs) < (['completed', 'failed'].includes(state.phase) ? 10000 : 90000)
      ? state : null;
  } catch { return null; }
}

module.exports = { poolPaths, snapshotPath, readPool, migrateDefault, instanceActive, assignments,
  accountHolder, assertCredentialAvailable, accountLockPath, acquireAccountLock, readProvisioned, writeProvisioned,
  activeCredentialState, provisionAccount, reprovisionActive, swapAccounts,
  reconcileActive,
  addPoolAccount, assertAccountRemovable, removePoolAccountLocked, deleteInstanceWithAccounts, recordRelease,
  updateCredential, updateCredentialLocked, readSwitchState, findSnapshot, digest, atomicWrite, atomicJson };
