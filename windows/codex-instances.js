'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

const ID = /^[a-z][a-z0-9-]{0,39}$/;
const APP = 'codex-status';

function locations(env = process.env) {
  const home = env.USERPROFILE || os.homedir();
  const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  // MSIX virtualizes AppData depending on how this process was launched.
  // Keep instance metadata and profiles outside it so Start Menu and app
  // launches see the same saved instances, including after a reboot.
  const storage = path.join(home, '.codex-status', 'windows');
  const root = path.join(storage, 'instances');
  return { home, root, registry: path.join(storage, 'instances.json'),
    legacyStores: [
      { registry: path.join(roaming, APP, 'instances.json'), root: path.join(local, APP, 'instances') },
      { registry: path.join(local, 'Packages', 'OpenAI.Codex_2p2nqsd0c76g0', 'LocalCache', 'Roaming', APP, 'instances.json'),
        root: path.join(local, 'Packages', 'OpenAI.Codex_2p2nqsd0c76g0', 'LocalCache', 'Local', APP, 'instances') },
    ],
    defaultHome: path.resolve(env.CODEX_HOME || path.join(home, '.codex')),
    defaultProfile: path.join(roaming, 'Codex', 'web', 'Codex') };
}

function readJson(filename) { return JSON.parse(fs.readFileSync(filename, 'utf8')); }
function atomicJson(filename, value) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const temp = `${filename}.${process.pid}.tmp`;
  try { fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' }); fs.renameSync(temp, filename); }
  finally { try { fs.unlinkSync(temp); } catch {} }
}

function defaultRecord(loc) {
  return { id: 'default', name: 'Main', codexHome: loc.defaultHome,
    desktopProfile: loc.defaultProfile, isDefault: true };
}

function migrateLegacyInstances(loc) {
  if (fs.existsSync(loc.registry)) return;
  const records = new Map();
  for (const store of loc.legacyStores || []) {
    if (!fs.existsSync(store.registry)) continue;
    const saved = readJson(store.registry);
    if (saved?.version !== 1 || !Array.isArray(saved.instances)) throw new Error('INSTANCE_REGISTRY_INVALID');
    for (const record of saved.instances) {
      if (!ID.test(record?.id || '') || record.id === 'default') throw new Error('INSTANCE_REGISTRY_INVALID');
      if (records.has(record.id)) continue;
      const source = path.join(store.root, record.id);
      if (!fs.existsSync(path.join(source, 'codex-home')) || !fs.existsSync(path.join(source, 'desktop-profile'))) {
        throw new Error(`INSTANCE_MIGRATION_SOURCE_MISSING:${record.id}`);
      }
      const target = path.join(loc.root, record.id);
      if (fs.existsSync(target)) throw new Error(`INSTANCE_MIGRATION_TARGET_EXISTS:${record.id}`);
      records.set(record.id, { record, source, target });
    }
  }
  if (!records.size) return;
  const migrated = [];
  for (const { record, source, target } of records.values()) {
    fs.mkdirSync(loc.root, { recursive: true });
    fs.cpSync(source, target, { recursive: true, errorOnExist: true, force: false });
    migrated.push({ ...record, codexHome: path.join(target, 'codex-home'),
      desktopProfile: path.join(target, 'desktop-profile') });
  }
  // Publish only once every profile has copied successfully; retain originals.
  atomicJson(loc.registry, { version: 1, instances: migrated });
}

function readInstances(loc = locations()) {
  migrateLegacyInstances(loc);
  let saved;
  try { saved = readJson(loc.registry); }
  catch (error) { if (error.code === 'ENOENT') return [defaultRecord(loc)]; throw new Error('INSTANCE_REGISTRY_INVALID'); }
  if (saved?.version !== 1 || !Array.isArray(saved.instances)) throw new Error('INSTANCE_REGISTRY_INVALID');
  const records = [defaultRecord(loc)];
  const seen = new Set(['default']);
  for (const value of saved.instances) {
    if (!value || !ID.test(value.id) || value.id === 'default' || seen.has(value.id) ||
        value.codexHome !== path.join(loc.root, value.id, 'codex-home') ||
        value.desktopProfile !== path.join(loc.root, value.id, 'desktop-profile') ||
        typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80) {
      throw new Error('INSTANCE_REGISTRY_INVALID');
    }
    seen.add(value.id); records.push(value);
  }
  return records;
}

function accountSources(codexHome) {
  const registry = readJson(path.join(codexHome, 'accounts', 'registry.json'));
  const entries = Array.isArray(registry.accounts) ? registry.accounts : Object.values(registry.accounts || {});
  const byId = new Map();
  for (const entry of entries) {
    const accountId = entry.chatgpt_account_id || entry.accountId || entry.tokens?.account_id;
    if (accountId) byId.set(accountId, entry);
  }
  const files = fs.readdirSync(path.join(codexHome, 'accounts')).filter(name => name.endsWith('.auth.json'));
  const snapshots = new Map();
  for (const name of files) {
    const filename = path.join(codexHome, 'accounts', name);
    const accountId = readJson(filename)?.tokens?.account_id;
    if (accountId) snapshots.set(accountId, filename);
  }
  const auth = readJson(path.join(codexHome, 'auth.json'));
  if (auth?.tokens?.account_id && !byId.has(auth.tokens.account_id)) byId.set(auth.tokens.account_id, auth);
  return [...byId].map(([accountId, entry]) => ({ accountId, entry,
    snapshot: accountId === auth?.tokens?.account_id ? path.join(codexHome, 'auth.json') : snapshots.get(accountId),
    label: entry.alias || entry.email || entry.account_name || entry.tokens?.email || accountId.slice(0, 12) }))
    .filter(value => value.snapshot);
}

function createInstance(name, accountId, loc = locations()) {
  const cleanName = String(name || '').trim();
  if (!cleanName || cleanName.length > 80 || /[\x00-\x1f\x7f]/.test(cleanName)) throw new Error('INVALID_INSTANCE_NAME');
  const records = readInstances(loc);
  const used = new Set(records.map(value => value.id));
  const base = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'instance';
  let id = base, suffix = 2;
  while (used.has(id)) id = `${base.slice(0, 36)}-${suffix++}`;
  const primary = records[0];
  const sources = accountSources(primary.codexHome);
  const selected = sources.find(value => value.accountId === accountId);
  if (!selected) throw new Error('INSTANCE_ACCOUNT_SNAPSHOT_MISSING');
  const root = path.join(loc.root, id);
  if (fs.existsSync(root)) throw new Error('INSTANCE_PATH_EXISTS');
  const record = { id, name: cleanName, codexHome: path.join(root, 'codex-home'),
    desktopProfile: path.join(root, 'desktop-profile'), accountId, accountLabel: selected.label,
    createdAt: new Date().toISOString() };
  try {
    fs.mkdirSync(path.join(record.codexHome, 'accounts'), { recursive: true });
    fs.mkdirSync(record.desktopProfile, { recursive: true });
    const primaryAccounts = path.join(primary.codexHome, 'accounts');
    fs.copyFileSync(path.join(primaryAccounts, 'registry.json'), path.join(record.codexHome, 'accounts', 'registry.json'));
    for (const file of fs.readdirSync(primaryAccounts).filter(value => value.endsWith('.auth.json'))) {
      fs.copyFileSync(path.join(primaryAccounts, file), path.join(record.codexHome, 'accounts', file), fs.constants.COPYFILE_EXCL);
    }
    fs.copyFileSync(selected.snapshot, path.join(record.codexHome, 'auth.json'), fs.constants.COPYFILE_EXCL);
    const registryCopy = readJson(path.join(record.codexHome, 'accounts', 'registry.json'));
    const selectedEntry = (Array.isArray(registryCopy.accounts) ? registryCopy.accounts : Object.values(registryCopy.accounts || {}))
      .find(value => (value.chatgpt_account_id || value.accountId || value.tokens?.account_id) === accountId);
    if (selectedEntry?.account_key) registryCopy.active_account_key = selectedEntry.account_key;
    atomicJson(path.join(record.codexHome, 'accounts', 'registry.json'), registryCopy);
    const registry = { version: 1, instances: [...records.slice(1).map(({ isDefault, ...value }) => value), record] };
    atomicJson(loc.registry, registry);
    return record;
  } catch (error) {
    fs.rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

function chatGptBinary() {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 -ExpandProperty InstallLocation)"],
  { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  const install = result.stdout?.trim();
  if (result.error || result.status !== 0 || !install) throw new Error('CODEX_APP_NOT_FOUND');
  const binary = path.join(install, 'app', 'ChatGPT.exe');
  if (!fs.existsSync(binary)) throw new Error('CODEX_APP_NOT_FOUND');
  return binary;
}

function listProcessRoots() {
  const script = "$ErrorActionPreference='Stop'; Get-CimInstance Win32_Process -Filter \"Name = 'ChatGPT.exe'\" | Where-Object { $_.CommandLine -notmatch '--type=' } | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress";
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  if (result.error || result.status !== 0) return [];
  try { const parsed = JSON.parse(result.stdout || '[]'); return Array.isArray(parsed) ? parsed : [parsed]; }
  catch { return []; }
}

async function instanceStatesAsync(loc = locations()) {
  const script = "$ErrorActionPreference='Stop'; Get-CimInstance Win32_Process -Filter \"Name = 'ChatGPT.exe'\" | Where-Object { $_.CommandLine -notmatch '--type=' } | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress";
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  const parsed = JSON.parse(stdout.trim() || '[]');
  return instanceStates(loc, Array.isArray(parsed) ? parsed : [parsed]);
}

function instanceStates(loc = locations(), roots = listProcessRoots()) {
  return readInstances(loc).map(record => {
    const process = record.isDefault
      ? roots.find(item => !String(item.CommandLine).includes('--user-data-dir='))
      : roots.find(item => String(item.CommandLine).includes(`--user-data-dir=${record.desktopProfile}`));
    let accountLabel = record.accountLabel || 'Current profile';
    try {
      const auth = readJson(path.join(record.codexHome, 'auth.json'));
      const token = auth?.tokens?.id_token || auth?.tokens?.access_token;
      const claims = JSON.parse(Buffer.from(String(token || '').split('.')[1] || '', 'base64url').toString('utf8'));
      const currentId = auth?.tokens?.account_id || auth?.tokens?.chatgpt_account_id ||
        claims['https://api.openai.com/auth']?.chatgpt_account_id;
      const account = accountSources(record.codexHome).find(value => value.accountId === currentId);
      accountLabel = account?.label || claims['https://api.openai.com/profile']?.email || auth.email || accountLabel;
    } catch {}
    let accountId = record.accountId || null;
    try {
      const auth = readJson(path.join(record.codexHome, 'auth.json'));
      const token = auth?.tokens?.id_token || auth?.tokens?.access_token;
      const claims = JSON.parse(Buffer.from(String(token || '').split('.')[1] || '', 'base64url').toString('utf8'));
      accountId = auth?.tokens?.account_id || auth?.tokens?.chatgpt_account_id ||
        claims['https://api.openai.com/auth']?.chatgpt_account_id || accountId;
    } catch {}
    return { ...record, accountId, accountLabel, state: process ? 'RUNNING' : 'STOPPED', pid: process?.ProcessId || null };
  });
}

function openInstance(id, loc = locations()) {
  const record = readInstances(loc).find(value => value.id === id);
  if (!record) throw new Error('INSTANCE_NOT_FOUND');
  const binary = chatGptBinary();
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [`--user-data-dir=${record.desktopProfile}`], {
      detached: true, stdio: 'ignore', windowsHide: false,
      env: { ...process.env, CODEX_HOME: record.codexHome,
        CODEX_ELECTRON_USER_DATA_PATH: record.desktopProfile },
    });
    child.once('error', error => reject(new Error(`CODEX_APP_START_FAILED:${error.code || error.message}`)));
    child.once('spawn', () => { child.unref(); resolve(record); });
  });
}

function startInstance(id, loc = locations()) {
  if (instanceStates(loc).find(value => value.id === id)?.state === 'RUNNING') throw new Error('INSTANCE_ALREADY_RUNNING');
  return openInstance(id, loc);
}

module.exports = { locations, readInstances, accountSources, createInstance, instanceStates, instanceStatesAsync, startInstance, openInstance };
