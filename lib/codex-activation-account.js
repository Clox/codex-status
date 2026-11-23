'use strict';

const fs = require('fs');
const path = require('path');
const { assessCacheHealth, isFiveHourDormant, usageQuality } = require('./codex-usage-cache');

function readJson(filename) {
  return JSON.parse(fs.readFileSync(filename, 'utf8'));
}

function decodeSimpleShellValue(value) {
  if (/[$'"`]/.test(value)) throw new Error('UNSUPPORTED_LOCAL_CONFIG_VALUE');
  return value.replace(/\\(.)/g, '$1');
}

function configuredValue(configFile, name) {
  const line = fs.readFileSync(configFile, 'utf8')
    .split(/\r?\n/)
    .find(candidate => candidate.startsWith(`${name}=`));
  if (!line) return null;
  return decodeSimpleShellValue(line.slice(line.indexOf('=') + 1));
}

function configuredSelector(configFile, number) {
  const selector = configuredValue(configFile, `ACCOUNT_${number}`);
  if (!selector) throw new Error('ACCOUNT_SELECTOR_MISSING');
  return selector;
}

function accountIdentifiers(account) {
  return [account.email, account.account_name, account.alias]
    .filter(value => typeof value === 'string' && value.length > 0)
    .map(value => value.toLocaleLowerCase('sv-SE'));
}

function findAccount(accounts, selector) {
  const wanted = selector.toLocaleLowerCase('sv-SE');
  const matches = accounts.filter(account => accountIdentifiers(account)
    .some(identifier => identifier.includes(wanted) || wanted.includes(identifier)));
  if (matches.length !== 1) throw new Error('ACCOUNT_SELECTOR_AMBIGUOUS');
  return matches[0];
}

function loadCredential(codexHome, accountId) {
  const directory = path.join(codexHome, 'accounts');
  for (const filename of fs.readdirSync(directory).filter(name => name.endsWith('.auth.json'))) {
    const auth = readJson(path.join(directory, filename));
    if (auth?.tokens?.account_id === accountId && auth?.tokens?.access_token) {
      return auth.tokens.access_token;
    }
  }
  throw new Error('ACCOUNT_CREDENTIAL_MISSING');
}

function verifiedExhaustionForAccount(eventState, accountId) {
  const exhaustion = eventState?.exhaustions?.[accountId];
  return exhaustion?.verified === true &&
    exhaustion.accountId === accountId &&
    exhaustion.errorKind === 'usageLimitExceeded' &&
    exhaustion.willRetry === false &&
    exhaustion.turnStatus === 'failed' &&
    exhaustion.threadIdentityVerified === true
    ? exhaustion
    : null;
}

function unresolvedVerifiedExhaustion(exhaustion, usageCache, accountId, nowMs = Date.now()) {
  if (!exhaustion) return null;
  const entry = usageCache?.accounts?.[accountId];
  const cacheHealth = assessCacheHealth(usageCache, nowMs);
  const observedAtMs = Number(entry?.refresh?.lastSuccessAt);
  if (usageQuality(entry, { nowMs, cacheHealth }) === 'verified' &&
      isFiveHourDormant(entry, { nowMs, cacheHealth }) &&
      entry.secondary?.remainingPercent > 0 &&
      entry.rateLimitReachedTypeObserved === true &&
      entry.rateLimitReachedType === null &&
      observedAtMs > Number(exhaustion.observedAtMs)) return null;
  return exhaustion;
}

function assertAccountNotVerifiedExhausted(eventStateFile, accountId, usageCache = null) {
  let eventState;
  try {
    eventState = readJson(eventStateFile);
  } catch {
    throw new Error('ACTIVATION_EXHAUSTION_STATE_UNVERIFIED');
  }
  const exhaustion = unresolvedVerifiedExhaustion(
    verifiedExhaustionForAccount(eventState, accountId), usageCache, accountId);
  if (exhaustion) {
    const error = new Error('ACCOUNT_VERIFIED_EXHAUSTED');
    error.exhaustionObservedAtMs = Number(exhaustion.observedAtMs) || null;
    throw error;
  }
}

module.exports = {
  configuredSelector,
  configuredValue,
  assertAccountNotVerifiedExhausted,
  findAccount,
  loadCredential,
  readJson,
  unresolvedVerifiedExhaustion,
  verifiedExhaustionForAccount,
};
