'use strict';

// The sandbox cannot inspect other processes' /proc entries from its user
// namespace. This write-restricted reader emits only the existing safe summary.
const { locations } = require('../lib/codex-instances');
const { safeInstanceSummary } = require('../lib/codex-center-service');
const loc = locations();
function publish() {
  process.stdout.write(`${JSON.stringify(safeInstanceSummary(loc))}\n`);
}
publish();
setInterval(publish, 30_000);
process.stdout.on('error', () => process.exit(0));
