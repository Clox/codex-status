'use strict';
require('./test-isolation');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('DEV rollback switches releases without altering state or the host service manager', t => {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'status-dev-rollback-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const base=path.join(home,'.local','share','codex-status-dev');
  const current=path.join(base,'releases','release-current');
  const previous=path.join(base,'releases','release-previous');
  const mock=path.join(home,'mock');
  for(const p of [current,previous,path.join(base,'bin'),path.join(base,'state'),mock])fs.mkdirSync(p,{recursive:true});
  // Release names follow the installer's release.XXXXXXXX convention.
  const currentRelease=path.join(base,'releases','release.current');
  const previousRelease=path.join(base,'releases','release.previous');
  fs.renameSync(current,currentRelease);fs.renameSync(previous,previousRelease);
  fs.writeFileSync(path.join(previousRelease,'launcher'),'#!/bin/sh\necho previous\n',{mode:0o755});
  fs.writeFileSync(path.join(base,'state','store.json'),'preserved');
  fs.writeFileSync(path.join(mock,'systemctl'),'#!/bin/sh\ncase "$*" in *is-active*) exit 1;; *) exit 0;; esac\n',{mode:0o755});
  const launcher=path.join(base,'bin','codex-status-dev');
  fs.copyFileSync(path.join(__dirname,'..','dev','codex-status-dev'),launcher);
  fs.symlinkSync(currentRelease,path.join(base,'current'));
  fs.symlinkSync(previousRelease,path.join(base,'previous'));
  const r=spawnSync('/bin/bash',[launcher,'rollback'],{encoding:'utf8',env:{...process.env,HOME:home,PATH:mock+':/usr/bin:/bin'}});
  assert.equal(r.status,0,r.stderr);
  assert.equal(fs.realpathSync(path.join(base,'current')),previousRelease);
  assert.equal(fs.realpathSync(path.join(base,'previous')),currentRelease);
  assert.equal(fs.readFileSync(path.join(base,'state','store.json'),'utf8'),'preserved');
  assert.match(fs.readFileSync(launcher,'utf8'),/previous/);
});
