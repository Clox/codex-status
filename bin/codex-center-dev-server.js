#!/usr/bin/env node
'use strict';

const path = require('node:path');
const readline = require('node:readline');
const { locations } = require('../lib/codex-instances');
const { buildSnapshot, createCenterServer } = require('../lib/codex-center-service');
const { readThreads } = require('../lib/codex-center-threads');
const { readHookSignals, hookDescription } = require('../lib/codex-center-hooks');
const { createOperations } = require('../lib/codex-center-operations');

async function main() {
  const storePath = process.env.CODEX_CENTER_STORE;
  if (!storePath || !path.isAbsolute(storePath)) throw new Error('DEV_STORE_PATH_REQUIRED');
  const loc = locations();
  let summary = null;
  let summaryAt = 0;
  const input = readline.createInterface({ input: process.stdin });
  const firstSummary = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DEV_PROCESS_READER_TIMEOUT')), 15000);
    input.on('line', line => {
      try {
        const value = JSON.parse(line);
        if (!Array.isArray(value)) return;
        summary = value;
        summaryAt = Date.now();
        clearTimeout(timer);
        resolve();
      } catch {}
    });
    input.once('close', () => { clearTimeout(timer); if (!summary) reject(new Error('DEV_PROCESS_READER_CLOSED')); });
  });
  await firstSummary;
  let threadView = null;
  let accountView = null;
  const operations = createOperations({ storePath, loc, workerPath: path.join(__dirname, 'codex-center-dev-inventory.js'),
    getThreads: () => threadView, getAccounts: () => accountView });
  const snapshotReader = options => {
    threadView = readThreads({ loc, storePath });
    const signals = readHookSignals(storePath);
    for (const thread of threadView.threads) {
      const signal = signals.get(thread.instanceId + ':' + thread.id);
      if (signal) thread.hookSignal = { event: signal.event, category: signal.category, at: signal.at, description: hookDescription(signal) };
    }
    operations.observe(threadView);
    const snapshot = buildSnapshot({ ...options, threadView, instanceSummary:
      Date.now() - summaryAt < 75_000 ? summary : summary.map(item => ({ ...item, state: 'unknown' })) });
    accountView = snapshot.accountView;
    return snapshot;
  };
  const discoverProjects = () => operations.action({ type: 'refresh' });
  const service = createCenterServer({ port: 8767, sourceReadOnly: true, loc, storePath, discoverProjects, snapshotReader, operations });
  console.log(`Codex Status DEV: ${await service.listen()}`);
  const close = async () => { operations.close(); await service.close(); process.exit(0); };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
