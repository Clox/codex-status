#!/usr/bin/env node
'use strict';
const path = require('node:path');
const os = require('node:os');
const { acquireOperationLock } = require('../lib/codex-operation-lock');
const { config, readPrivateJson, writePrivateJson, snapshot, deliver } = require('../lib/codex-background-notifications');

async function main() {
  if (process.argv.slice(2).some(a => a !== '--once')) throw Error('NOTIFY_ARGUMENT_INVALID');
  const once = process.argv.includes('--once');
  const base = process.env.CODEX_STATUS_DEV_BASE || path.join(os.homedir(),'.local/share/codex-status-dev');
  const root = path.join(base,'state','client');
  const configFile = path.join(base,'state','notifier-config.json');
  const seenFile = path.join(base,'state','notifier-seen.json');
  const store = path.join(base,'state','store.json');
  const release = acquireOperationLock(path.join(base,'state','notifier.lock'));
  let stopped = false, wake = null;
  const stop = () => { stopped = true; if (wake) wake(); };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    while (!stopped) {
      try {
        const cfg = config(readPrivateJson(configFile, {}));
        const events = cfg.desktop || cfg.mobile ? await snapshot(root, store) : [];
        const result = await deliver(events, cfg, readPrivateJson(seenFile, {}));
        writePrivateJson(seenFile, result.state);
        if (result.failures.length) console.error('Codex notification delivery unavailable');
      } catch { console.error('Codex notification cycle unavailable'); if (once) process.exitCode = 1; }
      if (once) break;
      if (!stopped) await new Promise(resolve => {
        const timer = setTimeout(resolve,15000);
        wake = () => { clearTimeout(timer); resolve(); };
      });
    }
  } finally { release(); }
}
if (require.main === module) main().catch(() => { console.error('Codex notifier failed'); process.exitCode = 1; });
