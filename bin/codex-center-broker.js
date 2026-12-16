#!/usr/bin/env node
'use strict';
const { createBroker } = require('../lib/codex-center-broker');
const broker = createBroker();
broker.listen().catch(error => { console.error(error.code || 'BROKER_START_FAILED'); process.exitCode = 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => broker.close().finally(() => process.exit(0)));
