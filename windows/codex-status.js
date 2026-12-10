'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline/promises');
const { rankAccounts, recommendAccount } = require('../lib/codex-account-ranking');
const { resolveActiveAccount } = require('../lib/codex-account-state');
const { runAccountSwitch } = require('../lib/codex-account-switch-core');
const { resolveCodexAuth, runCodexAuth } = require('../lib/codex-auth-command');
const { recommendationLines, renderAccountTableRow } = require('../lib/codex-status-render');
const {
  assessCacheHealth,
  isFiveHourDormant,
  isWeeklyDormant,
  refreshUsageCache,
  resolveUsage,
  shouldRefreshCache,
  DEFAULT_POLL_INTERVAL_MS,
} = require('../lib/codex-usage-cache');
const { fetchUsage } = require('../lib/codex-usage-api');
const { tableCell, usageBar } = require('../lib/codex-usage-format');
const { accountSources, createInstance, instanceStates, instanceStatesAsync, startInstance, openInstance } = require('./codex-instances');

const APP_NAME = 'codex-status';
const POLL_INTERVAL_MS = Number(process.env.USAGE_REFRESH_INTERVAL_MS || DEFAULT_POLL_INTERVAL_MS);

function locations(env = process.env) {
  const home = env.USERPROFILE || os.homedir();
  const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const codexHome = path.resolve(env.CODEX_HOME || path.join(home, '.codex'));
  const configHome = path.join(roaming, APP_NAME);
  const cacheHome = path.join(local, APP_NAME, 'cache');
  return {
    home,
    codexHome,
    configHome,
    cacheHome,
    registryPath: path.join(codexHome, 'accounts', 'registry.json'),
    authPath: path.join(codexHome, 'auth.json'),
    usagePath: path.join(cacheHome, 'usage.json'),
    lockPath: path.join(cacheHome, 'usage-refresh.lock'),
    switchStatePath: path.join(cacheHome, 'account-switch.json'),
  };
}

function readJson(filename) {
  try { return JSON.parse(fs.readFileSync(filename, 'utf8')); }
  catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

function accountArray(registry) {
  if (Array.isArray(registry?.accounts)) return registry.accounts;
  if (registry?.accounts && typeof registry.accounts === 'object') return Object.values(registry.accounts);
  return [];
}

function claimsFromToken(token) {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return {};
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch { return {}; }
}

function identityFromAuth(auth) {
  const tokens = auth?.tokens || {};
  const claims = claimsFromToken(tokens.id_token || tokens.access_token);
  const openai = claims['https://api.openai.com/auth'] || {};
  const profile = claims['https://api.openai.com/profile'] || {};
  const accountId = tokens.account_id || tokens.chatgpt_account_id || openai.chatgpt_account_id || null;
  return {
    accountId,
    label: auth?.email || auth?.account_name || profile.email || claims.email || null,
    accessToken: tokens.access_token || null,
  };
}

function safeLabel(value) {
  return String(value || '').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}

function codexAuthAvailable(env = process.env) {
  return Boolean(resolveCodexAuth(env.CODEX_AUTH_BIN || 'codex-auth'));
}

function readAccounts(loc, { authAvailable = codexAuthAvailable() } = {}) {
  const registry = readJson(loc.registryPath);
  const globalAuth = readJson(loc.authPath);
  const currentIdentity = identityFromAuth(globalAuth);
  const listed = accountArray(registry);
  const accounts = new Map();
  for (const raw of listed) {
    const accountId = raw?.chatgpt_account_id || raw?.accountId || raw?.tokens?.account_id;
    if (!accountId) continue;
    accounts.set(accountId, {
      accountId,
      accountKey: raw.account_key || null,
      label: safeLabel(raw.alias || raw.email || raw.account_name || String(accountId).slice(0, 12)),
      source: raw,
    });
  }
  const credentials = new Map();
  if (currentIdentity.accountId && currentIdentity.accessToken) {
    credentials.set(currentIdentity.accountId, currentIdentity.accessToken);
  }
  const accountDirectory = path.join(loc.codexHome, 'accounts');
  try {
    for (const filename of fs.readdirSync(accountDirectory).filter(name => name.endsWith('.auth.json'))) {
      const identity = identityFromAuth(readJson(path.join(accountDirectory, filename)));
      if (!identity.accountId || !identity.accessToken) continue;
      credentials.set(identity.accountId, identity.accessToken);
      const prior = accounts.get(identity.accountId);
      if (!prior) accounts.set(identity.accountId, {
        accountId: identity.accountId,
        accountKey: null,
        label: safeLabel(identity.label || String(identity.accountId).slice(0, 12)),
        source: {},
      });
    }
  } catch (error) { if (error?.code !== 'ENOENT') throw error; }
  if (currentIdentity.accountId && !accounts.has(currentIdentity.accountId)) {
    accounts.set(currentIdentity.accountId, {
      accountId: currentIdentity.accountId,
      accountKey: null,
      label: safeLabel(currentIdentity.label || 'Current account'),
      source: {},
    });
  }
  let active = null;
  if (registry && globalAuth) {
    try { active = resolveActiveAccount(registry, globalAuth); } catch {}
  }
  const activeAccountId = active?.accountId || currentIdentity.accountId;
  return {
    registry,
    accounts: [...accounts.values()],
    credentials,
    activeAccountId,
    authAvailable,
    switchReady: Boolean(registry && active?.accountKey && accounts.size > 1 && authAvailable),
  };
}

function readUsageCache(loc) {
  return readJson(loc.usagePath) || {};
}

function writeJsonAtomic(filename, value) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const temporary = `${filename}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
    fs.renameSync(temporary, filename);
  } finally {
    try { fs.unlinkSync(temporary); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
  }
}

function acquireRefreshLock(loc, nowMs = Date.now()) {
  fs.mkdirSync(loc.cacheHome, { recursive: true });
  try { return fs.openSync(loc.lockPath, 'wx'); }
  catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    try {
      if (nowMs - fs.statSync(loc.lockPath).mtimeMs > 30_000) {
        fs.unlinkSync(loc.lockPath);
        return fs.openSync(loc.lockPath, 'wx');
      }
    } catch (statError) { if (statError?.code !== 'ENOENT') return null; }
    return null;
  }
}

async function refresh(loc, accountState, { nowMs = Date.now(), fetch = fetchUsage, force = false } = {}) {
  const lockFd = acquireRefreshLock(loc, nowMs);
  if (lockFd === null) return readUsageCache(loc);
  try {
    const previousCache = readUsageCache(loc);
    if (!force && !shouldRefreshCache(previousCache, nowMs, POLL_INTERVAL_MS)) return previousCache;
    const next = await refreshUsageCache({
      accounts: accountState.accounts.map(account => ({ accountId: account.accountId })),
      credentialsByAccountId: accountState.credentials,
      previousCache,
      fetchUsage: fetch,
      nowMs,
    });
    writeJsonAtomic(loc.usagePath, next);
    return next;
  } finally {
    fs.closeSync(lockFd);
    try { fs.unlinkSync(loc.lockPath); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
  }
}

function makeRows(accountState, usageCache, nowMs = Date.now()) {
  const health = assessCacheHealth(usageCache, nowMs);
  return rankAccounts(accountState.accounts.map((account, index) => {
    const usage = account.source?.last_usage || {};
    const resolved = resolveUsage({
      serverEntry: usageCache.accounts?.[account.accountId],
      localPrimaryRemaining: usage.primary?.used_percent == null ? null : 100 - Number(usage.primary.used_percent),
      localSecondaryRemaining: usage.secondary?.used_percent == null ? null : 100 - Number(usage.secondary.used_percent),
      localUsage: usage,
      nowMs,
      cacheHealth: health,
    });
    const primary = usageCache.accounts?.[account.accountId];
    return {
      ...account,
      sourceRow: String(index + 1),
      active: account.accountId === accountState.activeAccountId,
      fiveHourRemaining: resolved.primary.remainingPercent,
      fiveHourResetAt: resolved.primary.resetsAt,
      weeklyRemaining: resolved.secondary.remainingPercent,
      weeklyResetAt: resolved.secondary.resetsAt,
      fiveHourDormant: isFiveHourDormant(primary, { nowMs, cacheHealth: health }),
      weeklyDormant: isWeeklyDormant(primary, { nowMs, cacheHealth: health }),
      usageQuality: resolved.quality,
      usageSource: resolved.source,
      usageAgeMs: resolved.ageMs,
      errorKind: resolved.errorKind,
      httpStatus: resolved.httpStatus,
      verifiedExhausted: false,
      resetCredits: null,
    };
  }), { nowMs });
}

function formatRemaining(epochSeconds, nowMs) {
  if (!Number.isFinite(epochSeconds)) return '?';
  const minutes = Math.max(0, Math.ceil((epochSeconds * 1000 - nowMs) / 60_000));
  const hours = Math.floor(minutes / 60);
  return `${hours}:${String(minutes % 60).padStart(2, '0')}`;
}

function render(accountState, rows, message = '', nowMs = Date.now(), selectedInstanceId = null, selectionError = '', instanceView = null) {
  let instances = [];
  let instancesError = '';
  try { instances = instanceView ? instanceView.instances : instanceStates(); }
  catch (error) { instancesError = error.message; }
  if (instanceView?.instancesError) instancesError = instanceView.instancesError;
  const selectedInstance = instances.find(instance => instance.id === selectedInstanceId);
  const accountRows = selectedInstance
    ? rows.map(row => ({ ...row, active: row.accountId === selectedInstance.accountId }))
    : rows;
  const recommendation = recommendAccount(accountRows);
  const columns = process.stdout.columns || 110;
  const tableWidth = Math.max(1, columns - 1);
  const statusWidth = 5;
  const resetWidth = 8;
  const fiveHourWidth = 15;
  const weeklyWidth = 17;
  const scoreWidth = 5;
  const activityWidth = 8;
  const tableSeparatorOverhead = 6;
  const accountWidth = Math.max('ACCOUNT'.length,
    tableWidth - statusWidth - resetWidth - fiveHourWidth - weeklyWidth - scoreWidth - activityWidth - tableSeparatorOverhead);
  const renderedHeader = tableCell('ACCOUNT', accountWidth, 'center') +
    tableCell('STATU', statusWidth) +
    tableCell('RESETS', resetWidth, 'center') +
    tableCell('5H USAGE', fiveHourWidth, 'center') +
    tableCell('WEEKLY USAGE', weeklyWidth, 'center') +
    tableCell('PRIOR', scoreWidth) +
    'ACTIVITY'.padEnd(activityWidth, ' ');
  const divider = Array.from({ length: Array.from(renderedHeader).length }, () => '─');
  for (const [index, character] of Array.from(renderedHeader).entries()) {
    if (character === '│' && index < divider.length) divider[index] = '┼';
  }
  const output = [];
  output.push('\x1b[1;36mINSTANCES:\x1b[0m');
  for (const [index, instance] of instances.entries()) {
    output.push(`${index + 1}  ${instance.name} · ${instance.accountLabel || 'not signed in'} · ${instance.state.toLowerCase()}`);
  }
  if (instancesError) output.push(`Instances unavailable: ${instancesError}`);
  if (selectedInstance) {
    output.push('', `\x1b[1;33mSelected instance: ${selectedInstance.name}\x1b[0m`,
      `\x1b[1;33mChoose account [1-${Math.max(1, Math.min(9, rows.length))}] · [O] Open/focus · [Esc] cancel\x1b[0m`);
  }
  if (selectionError) output.push(`\x1b[1;31m${selectionError}\x1b[0m`);
  output.push('', '\x1b[1;36mACCOUNTS:\x1b[0m', renderedHeader, divider.join(''));
  for (const row of accountRows) {
    const displayRow = {
      ...row,
      fiveHour: Number.isFinite(row.fiveHourRemaining)
        ? `${Math.round(row.fiveHourRemaining)}%${usageBar(row.fiveHourRemaining)}${row.fiveHourDormant ? ' READY' : `(${formatRemaining(row.fiveHourResetAt, nowMs)})`}`
        : '-',
      weekly: Number.isFinite(row.weeklyRemaining)
        ? `${Math.round(row.weeklyRemaining)}%${usageBar(row.weeklyRemaining)}${row.weeklyDormant ? ' READY' : `(${formatRemaining(row.weeklyResetAt, nowMs)})`}`
        : '-',
      resetCredits: null,
      activity: '-',
    };
    output.push(renderAccountTableRow(displayRow, {
      columns: {},
      accountWidth,
      statusWidth,
      resetWidth,
      fiveHourWidth,
      weeklyWidth,
      scoreWidth,
      nowMs,
    }));
  }
  output.push(divider.join(''));
  output.push(...recommendationLines(recommendation, {
    instanceName: selectedInstance?.name || null,
    twoStage: !selectedInstance,
  }));
  output.push('');
  output.push(selectedInstance
    ? '\x1b[2mPress [1–9] to choose its account · [O] open/focus · [Esc] cancel\x1b[0m'
    : accountState.switchReady
    ? '\x1b[2mPress [1–9] instance, then [1–9] account · [N] new · [I] start · [A] add account · [R] refresh · [Q] quit\x1b[0m'
    : accountState.registry && accountState.accounts.length > 1 && !accountState.authAvailable
      ? '\x1b[1;33mInstall codex-auth to enable account switching: npm install -g @loongphy/codex-auth\x1b[0m'
    : !accountState.authAvailable
      ? '\x1b[1;33mInstall codex-auth to enable [A] add account and account switching.\x1b[0m'
    : accountState.registry
      ? '\x1b[2mPress [A] to add another account; [1–9] switches between registered accounts.\x1b[0m'
      : '\x1b[2mOnly the current account is available. Register it with codex-auth, then add accounts.\x1b[0m');
  if (accountState.accounts.some(account => accountState.credentials.has(account.accountId) === false)) {
    output.push('Some saved accounts have no local credential snapshot; their quota cannot be refreshed.');
  }
  if (message) {
    const color = /failed|error/i.test(message) ? '\x1b[1;31m' : '\x1b[1;32m';
    output.push(`\n${color}${message}\x1b[0m`);
  }
  return output.join('\n');
}

function switchAccount(loc, accountState, instance, row) {
  if (!accountState.switchReady || !row.accountKey) throw new Error('ACCOUNT_SWITCH_NOT_READY');
  if (!instance || !instance.codexHome) throw new Error('INSTANCE_NOT_FOUND');
  const instanceLoc = instance.id === 'default' ? loc : {
    ...loc,
    codexHome: instance.codexHome,
    authPath: path.join(instance.codexHome, 'auth.json'),
    registryPath: path.join(instance.codexHome, 'accounts', 'registry.json'),
    switchStatePath: path.join(path.dirname(instance.codexHome), 'account-switch.json'),
  };
  const result = runAccountSwitch({
    codexHome: instanceLoc.codexHome,
    targetAccountKey: row.accountKey,
    authBin: process.env.CODEX_AUTH_BIN || 'codex-auth',
    statePath: instanceLoc.switchStatePath,
    run: (command, args) => runCodexAuth(command, args, {
      env: instance.id === 'default' ? undefined : { ...process.env, CODEX_HOME: instance.codexHome },
    }),
  });
  return result;
}

async function buildSnapshot(loc, nowMs = Date.now(), { forceRefresh = false } = {}) {
  const accountState = readAccounts(loc);
  const [usageCache, instanceView] = await Promise.all([
    refresh(loc, accountState, { nowMs, force: forceRefresh }),
    instanceStatesAsync().then(instances => ({ instances, instancesError: '' }),
      error => ({ instances: [], instancesError: error.message })),
  ]);
  const rows = makeRows(accountState, usageCache, nowMs);
  return { accountState, usageCache, rows, ...instanceView,
    text: render(accountState, rows, '', nowMs, null, '', instanceView) };
}

async function printOnce() {
  const snapshot = await buildSnapshot(locations());
  process.stdout.write(`${snapshot.text}\n`);
}

async function startInteractive() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new Error('Start this status window from Windows Terminal or a PowerShell console.');
  }
  const loc = locations();
  process.stdout.write('\x1b]0;Codex status · Windows\x07');
  let stopped = false;
  let busy = false;
  let message = '';
  let selectedInstanceId = null;
  let selectionError = '';
  let refreshing = false;
  let snapshot = await buildSnapshot(loc);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  const draw = () => {
    const lines = render(snapshot.accountState, snapshot.rows, message, Date.now(), selectedInstanceId, selectionError, snapshot).split('\n');
    process.stdout.write(`\x1b[H${lines.map(line => `\x1b[2K${line}`).join('\r\n')}\x1b[0m\x1b[J`);
  };
  const close = () => {
    if (stopped) return;
    stopped = true;
    process.stdin.setRawMode(false);
    process.stdin.pause();
    process.stdout.write('\x1b[0m\x1b[?25h\n');
    process.exitCode = 0;
  };
  process.stdout.write('\x1b[?25l');
  draw();
  const timer = setInterval(async () => {
    if (busy || stopped || refreshing) return;
    refreshing = true;
    try {
      const next = await buildSnapshot(loc);
      if (!busy && !stopped) { snapshot = next; draw(); }
    }
    catch (error) { if (!busy && !stopped) { message = `Refresh failed: ${error.message}`; draw(); } }
    finally { refreshing = false; }
  }, 5_000);
  process.stdin.on('data', async data => {
    if (busy) return;
    const key = String(data).toLowerCase();
    if (key === 'q' || key === '\u0003') { clearInterval(timer); close(); return; }
    if (key === '\u001b' && selectedInstanceId) {
      selectedInstanceId = null;
      selectionError = '';
      message = 'Instance selection cancelled.';
      draw();
      return;
    }
    if (key === 'a') {
      if (!snapshot.accountState.authAvailable) {
        message = 'Install codex-auth before adding another account.';
        draw();
        return;
      }
      busy = true;
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write('\x1b[?25h\x1b[2J\x1b[H');
      try {
        const result = runCodexAuth(process.env.CODEX_AUTH_BIN || 'codex-auth', ['login'], {
          stdio: 'inherit', timeout: 10 * 60_000,
        });
        if (result.error) throw result.error;
        if (result.status !== 0) throw new Error(`codex-auth login exited with status ${result.status}`);
        message = 'Account added. Restart the Codex app to use the newly active account.';
      } catch (error) { message = `Account login failed: ${error.message}`; }
      try {
        snapshot = await buildSnapshot(loc, Date.now(), { forceRefresh: true });
      } catch (error) { message = `Account added; quota refresh failed: ${error.message}`; }
      process.stdin.setRawMode(true);
      process.stdin.resume();
      busy = false;
      draw();
      return;
    }
    if (key === 'n' || key === 'i') {
      busy = true;
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write('\x1b[?25h\x1b[2J\x1b[H');
      const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        const instances = instanceStates();
        let selected;
        if (key === 'n') {
          const name = await prompt.question('Name for the new Codex instance: ');
          const sources = accountSources(loc.codexHome);
          process.stdout.write('\nChoose its starting account:\n');
          sources.forEach((value, index) => process.stdout.write(` [${index + 1}] ${value.label}\n`));
          const answer = await prompt.question('Account number: ');
          if (!/^[1-9][0-9]*$/.test(answer) || !sources[Number(answer) - 1]) throw new Error('INVALID_ACCOUNT_SELECTION');
          selected = createInstance(name, sources[Number(answer) - 1].accountId);
        } else {
          process.stdout.write('Instances:\n');
          instances.forEach((value, index) => process.stdout.write(` [${index + 1}] ${value.name} (${value.state})\n`));
          const answer = await prompt.question('Instance number to start: ');
          if (!/^[1-9][0-9]*$/.test(answer) || !instances[Number(answer) - 1]) throw new Error('INVALID_INSTANCE_SELECTION');
          selected = instances[Number(answer) - 1];
        }
        await startInstance(selected.id);
        message = `${selected.name} started in its own Codex window.`;
        snapshot = await buildSnapshot(loc, Date.now(), { forceRefresh: true });
      } catch (error) { message = `Instance action failed: ${error.message}`; }
      finally {
        prompt.close();
        process.stdin.setRawMode(true);
        process.stdin.resume();
        busy = false;
      }
      draw();
      return;
    }
    if (key === 'r') {
      busy = true;
      message = 'Refreshing quotas…';
      draw();
      try { snapshot = await buildSnapshot(loc, Date.now(), { forceRefresh: true }); message = 'Quota refreshed.'; }
      catch (error) { message = `Refresh failed: ${error.message}`; }
      finally { busy = false; }
      draw();
      return;
    }
    if (key === 'o' && selectedInstanceId) {
      busy = true;
      try {
        const instance = snapshot.instances.find(value => value.id === selectedInstanceId);
        if (!instance) throw new Error('INSTANCE_NOT_FOUND');
        await openInstance(instance.id);
        message = `${instance.name} opened or focused.`;
        selectedInstanceId = null;
        selectionError = '';
        snapshot = await buildSnapshot(loc, Date.now());
      } catch (error) { selectionError = `Instance open failed: ${error.message}`; }
      finally { busy = false; }
      draw();
      return;
    }
    if (!/^[1-9]$/.test(key)) return;
    if (stopped) return;
    const instances = snapshot.instances;
    if (!selectedInstanceId) {
      const selected = instances[Number(key) - 1];
      if (!selected) { message = 'No instance at that number.'; draw(); return; }
      selectedInstanceId = selected.id;
      selectionError = '';
      message = `Selected instance: ${selected.name}. Choose an account number.`;
      draw();
      return;
    }
    const selected = instances.find(value => value.id === selectedInstanceId);
    if (!selected) { selectedInstanceId = null; message = 'Selected instance is no longer registered.'; draw(); return; }
    const row = snapshot.rows.find(value => value.rank === Number(key));
    if (!row) return;
    if (row.accountId === selected.accountId) {
      message = `${row.label} is already active in ${selected.name}.`;
      selectedInstanceId = null;
      draw();
      return;
    }
    busy = true;
    try {
      switchAccount(loc, snapshot.accountState, selected, row);
      message = `Switched ${selected.name} to ${row.label} and verified. Restart that Codex window before using the new account.`;
      selectedInstanceId = null;
      selectionError = '';
      snapshot = await buildSnapshot(loc, Date.now(), { forceRefresh: true });
    } catch (error) { selectionError = `Switch failed safely: ${error.message}`; }
    finally { busy = false; }
    draw();
  });
  process.once('SIGINT', () => { clearInterval(timer); close(); });
  process.once('exit', () => { if (!stopped) { try { process.stdin.setRawMode(false); } catch {} } });
}

if (require.main === module) {
  const operation = process.argv[2];
  const run = operation === '--once' ? printOnce : startInteractive;
  run().catch(error => {
    process.stderr.write(`Codex status failed safely: ${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  accountArray,
  buildSnapshot,
  codexAuthAvailable,
  identityFromAuth,
  locations,
  makeRows,
  readAccounts,
  resolveCodexAuth,
  render,
  runCodexAuth,
  switchAccount,
};
