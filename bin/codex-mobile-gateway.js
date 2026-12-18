#!/usr/bin/env node
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { createMobileGateway } = require('../lib/codex-mobile-gateway');
const { listenPairingAdmin, pairingAdminRequest } = require('../lib/codex-mobile-pairing');
const [command, root, value] = process.argv.slice(2);
if (!root || !path.isAbsolute(root)) { console.error('Ange absolut privat konfigurationskatalog.'); process.exit(64); }
const file = path.join(root, 'mobile.json');
async function main() {
  if (command === 'init') {
    const check = createMobileGateway({ origin: value }); check.close();
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify({ origin: value }, null, 2), { flag: 'wx', mode: 0o600 });
    console.log('Mobilkonfiguration skapad. Parkoppla från datorns gränssnitt.');
  } else if (command === 'pairing-code') {
    const result = await pairingAdminRequest(root, { action: 'issue' });
    console.log(result.code);
  } else if (command === 'serve') {
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    const server = createMobileGateway({ origin: config.origin, pairingRoot: root });
    server.on('error', () => { console.error('Mobilgateway kunde inte starta.'); process.exitCode = 1; });
    server.listen(8768, '127.0.0.1', () => {
      const admin = listenPairingAdmin(root, server.pairing);
      admin.on('error', () => { console.error('Parkopplingstjänsten kunde inte starta.'); server.close(); process.exitCode = 1; });
      server.on('close', () => admin.close());
      console.log('Mobilgateway lyssnar på 127.0.0.1:8768');
    });
  } else throw Error('Använd init, pairing-code eller serve.');
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
