'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { locations, readRegistry } = require('./codex-instances');
const { instanceActive } = require('./codex-account-pool');
const { assessCacheHealth, resolveUsage } = require('./codex-usage-cache');
const { rankAccounts, recommendAccount } = require('./codex-account-ranking');

function readJson(filename) {
  try { return JSON.parse(fs.readFileSync(filename, 'utf8')); } catch { return null; }
}

function accountRows(registry) {
  return Array.isArray(registry?.accounts) ? registry.accounts : Object.values(registry?.accounts || {});
}

function safeLabel(account) {
  const value = account.account_name || account.accountName || account.alias || account.email;
  if (typeof value !== 'string' || !value.trim()) return 'Okänt konto';
  return value.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}

function actionRef(secret, instanceId, accountKey) {
  if (!secret) return null;
  return crypto.createHmac('sha256', secret).update(`${instanceId}\0${accountKey}`).digest('base64url').slice(0, 24);
}

function readAccounts({ loc = locations(), nowMs = Date.now(), secret = null } = {}) {
  let registry;
  try { registry = readRegistry(loc); }
  catch { return { accounts: [], cacheHealth: { healthy: false }, generatedAt: new Date(nowMs).toISOString() }; }
  const cacheHome = process.env.XDG_CACHE_HOME || path.join(loc.home, '.cache');
  const usageCachePath = process.env.USAGE_CACHE || path.join(cacheHome, 'codex-account-switcher', 'usage.json');
  const usageCache = readJson(usageCachePath) || {};
  const cacheHealth = assessCacheHealth(usageCache, nowMs);
  const rows = [];
  const rankings = [];
  for (const instance of registry.instances) {
    const accountRegistry = readJson(path.join(instance.codexHome, 'accounts', 'registry.json'));
    if (!accountRegistry) continue;
    let active = null;
    try { active = instanceActive(instance); } catch {}
    for (const account of accountRows(accountRegistry)) {
      const id = account.chatgpt_account_id || account.accountId;
      const key = account.account_key || account.accountKey;
      if (!id || !key) continue;
      const resolved = resolveUsage({ serverEntry: usageCache.accounts?.[id] || null,
        localPrimaryRemaining: null, localSecondaryRemaining: null, nowMs, cacheHealth });
      const display = {
        instanceId: instance.instanceId,
        instanceName: instance.displayName,
        label: safeLabel(account),
        active: active?.accountKey === key,
        usageQuality: resolved.quality,
        fiveHourRemaining: resolved.primary?.remainingPercent ?? null,
        fiveHourResetAt: resolved.primary?.resetsAt ?? null,
        weeklyRemaining: resolved.secondary?.remainingPercent ?? null,
        weeklyResetAt: resolved.secondary?.resetsAt ?? null,
        planType: usageCache.accounts?.[id]?.planType || null,
        source: resolved.source,
        lastSuccessAt: resolved.lastSuccessAtMs || null,
        ageMs: Number.isFinite(resolved.ageMs) ? resolved.ageMs : null,
        errorKind: resolved.errorKind || null,
        accountRef: actionRef(secret, instance.instanceId, key),
        accountGroupRef: actionRef(secret, 'account-group', id),
      };
      rows.push(display);
      display.rankKey = `${instance.instanceId}:${key}`;
      rankings.push({ id: display.rankKey, label: display.label, active: display.active,
        usageQuality: display.usageQuality, fiveHourRemaining: display.fiveHourRemaining,
        fiveHourResetAt: display.fiveHourResetAt, weeklyRemaining: display.weeklyRemaining,
        weeklyResetAt: display.weeklyResetAt });
    }
  }
  const ranked = rankAccounts(rankings, { nowMs });
  const recommendation = recommendAccount(ranked, { nowMs });
  return { accounts: rows.map(row => {
      const { rankKey, ...visible } = row;
      return { ...visible, rank: ranked.find(value => value.id === rankKey)?.rank ?? null };
    }),
    cacheHealth, recommendation: { action: recommendation.action, reason: recommendation.reason,
      accountLabel: recommendation.account?.label || null },
    generatedAt: new Date(nowMs).toISOString() };
}

function switchInstanceAccount({ instanceId, accountRef, secret, loc = locations(), runner = spawnSync }) {
  if (typeof instanceId !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(instanceId)) throw new Error('INVALID_INSTANCE_ID');
  if (typeof accountRef !== 'string' || accountRef.length < 16 || !secret) throw new Error('INVALID_ACCOUNT_REFERENCE');
  const snapshot = readAccounts({ loc, secret });
  const visible = snapshot.accounts.find(value => value.instanceId === instanceId && value.accountRef === accountRef);
  if (!visible) throw new Error('ACCOUNT_REFERENCE_NOT_FOUND');
  const accountRegistry = readJson(path.join(readRegistry(loc).instances.find(value => value.instanceId === instanceId).codexHome,
    'accounts', 'registry.json'));
  const account = accountRows(accountRegistry).find(value => safeLabel(value) === visible.label &&
    actionRef(secret, instanceId, value.account_key || value.accountKey) === accountRef);
  if (!account) throw new Error('ACCOUNT_REFERENCE_NOT_FOUND');
  const accountKey = account.account_key || account.accountKey;
  const result = runner(process.execPath, [path.join(__dirname, '..', 'bin', 'codex-instance'),
    'switch-key', instanceId, Buffer.from(accountKey, 'utf8').toString('base64url')], {
    encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error || result.status !== 0) throw new Error('ACCOUNT_SWITCH_FAILED');
  return { success: true, instanceId, accountLabel: visible.label };
}

module.exports = { readAccounts, switchInstanceAccount, actionRef };
