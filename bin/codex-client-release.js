#!/usr/bin/env node
'use strict';
const release = require('../lib/codex-client-release');
const [action, base, value] = process.argv.slice(2);
try {
  if (!base) throw Error('RELEASE_INVALID');
  if (action === 'configure') release.configure(base, value);
  else if (action === 'prepare') console.log(JSON.stringify(release.prepare(base, value, process.argv[5])));
  else if (action === 'verify') console.log(JSON.stringify(release.verify(base, value)));
  else if (action === 'list') console.log(JSON.stringify(release.list(base)));
  else throw Error('RELEASE_INVALID');
} catch (error) {
  console.error(/^[A-Z_]+$/.test(error.message) ? error.message : 'RELEASE_FAILED');
  process.exitCode = 1;
}
