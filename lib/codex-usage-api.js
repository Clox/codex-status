'use strict';

async function fetchUsage(accountId, accessToken, { timeoutMs = 10_000, fetchImpl = fetch } = {}) {
  let response;
  try {
    response = await fetchImpl('https://chatgpt.com/backend-api/wham/usage', {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
        'ChatGPT-Account-Id': accountId,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (cause) {
    const error = new Error('usage request failed');
    error.errorKind = cause?.name === 'TimeoutError' || cause?.name === 'AbortError' ? 'timeout' : 'network';
    error.httpStatus = null;
    throw error;
  }
  if (!response.ok) {
    const error = new Error('usage endpoint rejected request');
    error.errorKind = response.status === 401
      ? 'auth-401'
      : response.status === 403
        ? 'auth-403'
        : response.status >= 500
          ? 'server'
          : 'http';
    error.httpStatus = response.status;
    throw error;
  }
  try {
    const payload = await response.json();
    const observedAtMs = Date.now();
    const serverDateMs = Date.parse(response.headers.get('date') || '');
    return {
      payload,
      observedAtMs,
      serverObservedAtMs: Number.isFinite(serverDateMs) ? serverDateMs : null,
    };
  } catch {
    const error = new Error('usage response was not valid JSON');
    error.errorKind = 'protocol';
    error.httpStatus = response.status;
    throw error;
  }
}

module.exports = { fetchUsage };
