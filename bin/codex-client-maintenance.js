#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { clientRequest } = require('../lib/codex-client-bridge');
const root = process.argv[2], action = process.argv[3];
if (!root || !['maintenance-lock', 'maintenance-unlock'].includes(action)) process.exit(64);
const store = path.join(root, 'state', 'store.json');
clientRequest(store, { action }).catch(e => { console.error(e.message); process.exitCode = 1; });
