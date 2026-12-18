'use strict';
require('./test-isolation');
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const os=require('node:os'), path=require('node:path'), {spawnSync}=require('node:child_process');
test('staging preserves current release and activation refuses an unlocked legacy client',t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'status-stage-test-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const base=path.join(home,'.local/share/codex-status-dev'), mock=path.join(home,'mock');
  fs.mkdirSync(path.join(base,'releases','release.old'),{recursive:true}); fs.mkdirSync(mock);
  fs.symlinkSync(path.join(base,'releases','release.old'),path.join(base,'current'));
  fs.writeFileSync(path.join(mock,'systemctl'),'#!/bin/sh\nexit 0\n',{mode:0o755});
  const env={...process.env,HOME:home,PATH:mock+':'+process.env.PATH};
  const run=name=>spawnSync(path.resolve(__dirname,'../dev',name),[],{env,encoding:'utf8',timeout:30000});
  const stage=run('stage-codex-status-dev'); assert.equal(stage.status,0,stage.stderr);
  const old=fs.realpathSync(path.join(base,'current')), staged=fs.realpathSync(path.join(base,'staged'));
  assert.notEqual(old,staged); assert.ok(fs.existsSync(path.join(staged,'commit')));
  const activate=run('activate-codex-status-dev'); assert.notEqual(activate.status,0);
  assert.equal(fs.realpathSync(path.join(base,'current')),old);
});
