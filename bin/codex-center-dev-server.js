#!/usr/bin/env node
'use strict';

const path = require('node:path');
const readline = require('node:readline');
const { locations } = require('../lib/codex-instances');
const { buildSnapshot, createCenterServer } = require('../lib/codex-center-service');
const { discoverDevProjects } = require('../lib/codex-center-dev-discovery');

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
  const discoverProjects = () => discoverDevProjects({ storePath, loc, roots: [path.join(loc.home, 'projects')] });
  const found = discoverProjects();
  console.log(`DEV inventory: ${found.projectsAdded} projects, ${found.worktreesAdded} worktrees added`);
  const snapshotReader = options => buildSnapshot({ ...options, instanceSummary:
    Date.now() - summaryAt < 75_000 ? summary : summary.map(item => ({ ...item, state: 'unknown' })) });
  const service = createCenterServer({ port: 8767, sourceReadOnly: true, loc, storePath, discoverProjects, snapshotReader });
  console.log(`Codex Status DEV: ${await service.listen()}`);
  const close = async () => { await service.close(); process.exit(0); };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
