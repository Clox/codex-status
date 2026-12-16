'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { acquireOperationLock } = require('./codex-operation-lock');

const EVENTS = new Set(['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse',
  'PermissionRequest', 'Stop', 'Interrupt', 'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact']);
const ID = /^[A-Za-z0-9._:-]{1,200}$/;

function activityCategory(payload) {
  const name = String(payload.tool_name || '').toLowerCase();
  if (['request_user_input', 'ask_user', 'requestuserinput'].includes(name)) return 'user-input';
  if (['apply_patch', 'write_file', 'edit_file'].includes(name)) return 'file-edit';
  if (!['bash', 'shell', 'shell_command', 'exec_command'].includes(name)) return 'tool';
  const input = payload.tool_input || {};
  const command = typeof input.command === 'string' ? input.command : typeof input.cmd === 'string' ? input.cmd : '';
  if (/^\s*git(?:\s|$)/.test(command)) return 'git';
  if (/^\s*(?:npm|pnpm|yarn|cargo|pytest|go)\s+(?:run\s+)?test(?:\s|$)/.test(command) || /^\s*pytest(?:\s|$)/.test(command)) return 'test';
  if (/^\s*(?:npm|pnpm|yarn|cargo|go)\s+(?:run\s+)?build(?:\s|$)/.test(command)) return 'build';
  return 'shell';
}

function signalPath(storePath, instanceId, threadId) {
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(instanceId || '') || !ID.test(threadId || '')) throw new Error('INVALID_HOOK_ID');
  const hash = crypto.createHash('sha256').update(instanceId + '\0' + threadId).digest('hex');
  return path.join(path.dirname(storePath), 'hook-signals', hash + '.json');
}

function recordHook(storePath, instanceId, payload, now = Date.now()) {
  if (!path.isAbsolute(storePath || '')) throw new Error('HOOK_STORE_REQUIRED');
  if (!payload || !EVENTS.has(payload.hook_event_name)) throw new Error('INVALID_HOOK_EVENT');
  const threadId = payload.session_id;
  const filename = signalPath(storePath, instanceId, threadId);
  const event = payload.hook_event_name;
  // Never persist prompts, tool arguments, responses, transcript paths or model output.
  const signal = { instanceId, threadId, event, at: now,
    category: ['PreToolUse', 'PostToolUse', 'PermissionRequest'].includes(event) ? activityCategory(payload) : null };
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const release = acquireOperationLock(filename + '.lock');
  try {
    const temporary = filename + '.' + crypto.randomUUID();
    try {
      fs.writeFileSync(temporary, JSON.stringify(signal), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, filename);
    } finally { try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
  } finally { release(); }
  return signal;
}

function readHook(storePath, instanceId, threadId, now = Date.now()) {
  try {
    const signal = JSON.parse(fs.readFileSync(signalPath(storePath, instanceId, threadId), 'utf8'));
    if (signal.instanceId !== instanceId || signal.threadId !== threadId || !EVENTS.has(signal.event) ||
        !Number.isFinite(signal.at) || signal.at > now || now - signal.at > 120000) return null;
    return signal;
  } catch { return null; }
}

function readHookSignals(storePath, now = Date.now()) {
  const directory = path.join(path.dirname(storePath), 'hook-signals');
  const signals = new Map();
  let names;
  try { names = fs.readdirSync(directory); } catch { return signals; }
  for (const name of names.filter(n => /^[a-f0-9]{64}\.json$/.test(n)).slice(0, 4000)) {
    try {
      const value = JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
      if (path.basename(signalPath(storePath, value.instanceId, value.threadId)) !== name ||
          !EVENTS.has(value.event) || !Number.isFinite(value.at) || value.at > now || now - value.at > 120000) continue;
      signals.set(value.instanceId + ':' + value.threadId, value);
    } catch {}
  }
  return signals;
}

const DESCRIPTIONS = { 'user-input': 'Användarfråga', 'file-edit': 'Filredigering', git: 'Git-operation', test: 'Testkommando',
  build: 'Byggkommando', shell: 'Skalkommando', tool: 'Verktyg' };

function hookDescription(signal) {
  if (!signal) return null;
  if (signal.event === 'PermissionRequest') return 'Godkännandeförfrågan observerad';
  if (signal.event === 'PreToolUse') return (DESCRIPTIONS[signal.category] || 'Verktyg') + ' observerat före körning';
  if (signal.event === 'PostToolUse') return (DESCRIPTIONS[signal.category] || 'Verktyg') + ' observerat efter körning';
  if (signal.event === 'UserPromptSubmit') return 'Ny prompt observerad';
  if (signal.event === 'Stop') return 'Stopp observerat';
  if (signal.event === 'Interrupt') return 'Avbrott observerat';
  return null;
}

module.exports = { EVENTS, activityCategory, signalPath, recordHook, readHook, readHookSignals, hookDescription };
