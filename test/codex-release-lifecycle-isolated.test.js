'use strict';
// Exercise the real release archive, verification, shell switch and rollback.
// systemctl and the client maintenance RPC are replaced inside a temporary
// directory. No host service or real user installation is addressed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const release = require('../lib/codex-client-release');

test('isolated real archive, busy guard, activation, rollback and tamper rejection', t => {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'codex-release-lifecycle-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const source=path.join(temp,'source'), base=path.join(temp,'base'), tools=path.join(temp,'tools');
  const write=(file,body,mode=0o644)=>{
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,body,{mode});
  };
  const copy=name=>write(path.join(source,name),fs.readFileSync(path.join(__dirname,'..',name)));
  for (const name of ['lib/codex-client-release.js','lib/codex-operation-lock.js',
    'bin/codex-client-release.js','bin/codex-release-activate.sh']) copy(name);
  write(path.join(source,'bin/codex-client-daemon.js'),"'use strict';\n");
  write(path.join(source,'lib/codex-client-manager.js'),"'use strict';\n");
  write(path.join(source,'bin/codex-client-maintenance.js'),
    "if(process.argv[3]==='maintenance-lock' && process.env.FAIL_GUARD){console.error('CLIENT_NOT_QUIESCENT');process.exit(1)}\n");
  write(path.join(source,'web/index.html'),'first');
  write(path.join(source,'dev/codex-status-dev'),'#!/bin/sh\nexit 0\n',0o755);
  write(path.join(source,'systemd/codex-status-dev-mobile.service'),'[Unit]\nDescription=Test\n');
  const git=(...args)=>execFileSync('git',['-C',source,...args],{stdio:'ignore'});
  git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.test');
  git('add','.');git('commit','-qm','first');
  fs.mkdirSync(path.join(base,'releases'),{recursive:true});
  release.configure(base,source);
  const first=release.prepare(base,source,null);
  write(path.join(source,'web/index.html'),'second');git('add','.');git('commit','-qm','second');
  const second=release.prepare(base,source,null);
  const target=id=>path.join(base,'releases',id);
  fs.symlinkSync(target(first.id),path.join(base,'current'));
  const active=path.join(temp,'active'); fs.writeFileSync(active,'yes');
  write(path.join(tools,'systemctl'),`#!/usr/bin/env node
const fs=require('node:fs'), flag=process.env.FAKE_ACTIVE;
const args=process.argv.slice(2);
if(args.includes('is-active')) process.exit(fs.existsSync(flag)?0:1);
if(args.includes('stop')) {try {fs.unlinkSync(flag)}catch {} process.exit(0);}
process.exit(1);
`,0o755);
  const shell=path.join(source,'bin/codex-release-activate.sh');
  const run=(selection,extra={})=>spawnSync('/bin/bash',[shell,base,selection],{
    encoding:'utf8',env:{...process.env,PATH:tools+path.delimiter+process.env.PATH,FAKE_ACTIVE:active,...extra}
  });
  const current=()=>fs.realpathSync(path.join(base,'current'));
  const previous=()=>fs.realpathSync(path.join(base,'previous'));
  const busy=run(second.id,{FAIL_GUARD:'1'});
  assert.notEqual(busy.status,0); assert.match(busy.stderr,/CLIENT_NOT_QUIESCENT/);
  assert.equal(current(),target(first.id)); assert.equal(fs.existsSync(active),true);
  const switched=run(second.id);
  assert.equal(switched.status,0,switched.stderr); assert.equal(current(),target(second.id));
  assert.equal(previous(),target(first.id));
  const rollback=run('rollback');
  assert.equal(rollback.status,0,rollback.stderr); assert.equal(current(),target(first.id));
  assert.equal(previous(),target(second.id));
  fs.writeFileSync(path.join(target(second.id),'web/index.html'),'tampered');
  const tampered=run(second.id);
  assert.notEqual(tampered.status,0); assert.match(tampered.stderr,/RELEASE_CHANGED/);
  assert.equal(current(),target(first.id)); assert.equal(previous(),target(second.id));
});
