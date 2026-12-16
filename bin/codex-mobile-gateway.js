#!/usr/bin/env node
'use strict';
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const {createMobileGateway}=require('../lib/codex-mobile-gateway');
const [command, root, value]=process.argv.slice(2);
if(!root || !path.isAbsolute(root)) { console.error('Ange absolut privat konfigurationskatalog.'); process.exit(64); }
const file=path.join(root,'mobile.json');
try {
  if(command==='init') {
    // Validate origin before creating credentials.
    const key=crypto.randomBytes(32).toString('hex');
    const check=createMobileGateway({origin:value,pairingKey:key}); check.close();
    fs.mkdirSync(root,{recursive:true,mode:0o700});
    fs.writeFileSync(file,JSON.stringify({origin:value,pairingKey:key},null,2),{flag:'wx',mode:0o600});
    console.log('Mobilkonfiguration skapad. Använd pairing-code lokalt för nyckeln.');
  } else {
    const config=JSON.parse(fs.readFileSync(file,'utf8'));
    if(command==='pairing-code') console.log(config.pairingKey);
    else if(command==='serve') {
      const server=createMobileGateway(config);
      server.listen(8768,'127.0.0.1',()=>console.log('Mobilgateway lyssnar på 127.0.0.1:8768'));
    } else throw Error('Använd init, pairing-code eller serve.');
  }
} catch(e) { console.error(e.message); process.exitCode=1; }
