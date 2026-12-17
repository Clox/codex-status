'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const activation = require('../lib/codex-release-activation');
const { run } = require('../bin/codex-release-worker');
function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(),'codex-release-worker-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  for (const id of ['release.current','release.previous']) {
    const dir = path.join(base,'releases',id);
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'launcher'),'#!/bin/sh\n',{mode:0o755});
    fs.writeFileSync(path.join(dir,'commit'),'a'.repeat(40));
  }
  fs.symlinkSync(path.join(base,'releases','release.current'),path.join(base,'current'));
  fs.symlinkSync(path.join(base,'releases','release.previous'),path.join(base,'previous'));
  return base;
}
test('activation requires explicit confirmation and retains previous and active information',t=>{
  const base = fixture(t);
  assert.throws(()=>activation.requestActivation(base,'rollback','now','wrong',()=>{}),/CONFIRMATION_REQUIRED/);
  assert.throws(()=>activation.requestActivation(base,'../../current','now','../../current',()=>{}),/RELEASE_INVALID/);
  let launched;
  const request = activation.requestActivation(base,'rollback','when-idle','rollback',r=>{launched=r;});
  assert.equal(launched.id,request.id);
  assert.equal(activation.details(base).rollback.commit,'a'.repeat(40));
  assert.equal(activation.details(base).active.id,'release.current');
  assert.throws(()=>activation.requestActivation(base,'rollback','now','rollback',()=>{}),/REQUEST_PENDING/);
  assert.throws(()=>activation.cancelActivation(base,request.id),/NOT_WAITING/);
});
test('scheduled activation waits for a verified idle guard, then restores services',async t=>{
  const base = fixture(t), calls = [];
  const request = activation.requestActivation(base,'rollback','when-idle','rollback',()=>{});
  let attempts = 0, waits = 0;
  await run(base,request.id,{
    runCommand(file,args) {
      calls.push([file,...args]);
      if (file === '/bin/bash') return ++attempts === 1 ?
        {status:1,stderr:'CLIENT_NOT_QUIESCENT'} : {status:0};
      if (file === 'systemctl' && args[1] === 'is-active') return {status:0};
      return {status:0};
    },
    delay:async ()=>{waits++; assert.equal(activation.readRequest(base).state,'waiting');}
  });
  assert.equal(attempts,2); assert.equal(waits,1);
  assert.equal(activation.readRequest(base).state,'completed');
  assert.ok(calls.some(c=>c[0] === 'systemctl' && c.includes('start')));
});
test('canceling a scheduled request never retries or starts services',async t=>{
  const base = fixture(t);
  const request = activation.requestActivation(base,'rollback','when-idle','rollback',()=>{});
  let attempts = 0;
  await run(base,request.id,{
    runCommand(file) {
      if (file === '/bin/bash') { attempts++; return {status:1,stderr:'CLIENT_NOT_QUIESCENT'}; }
      return {status:1};
    },
    delay:async ()=>{ activation.cancelActivation(base,request.id); }
  });
  assert.equal(attempts,1);
  assert.equal(activation.readRequest(base).state,'canceled');
});
test('immediate activation fails safely when busy and never retries',async t=>{
  const base = fixture(t);
  const request = activation.requestActivation(base,'rollback','now','rollback',()=>{});
  let attempts = 0;
  await run(base,request.id,{runCommand(file) {
    if (file === '/bin/bash') { attempts++; return {status:1,stderr:'CLIENT_NOT_QUIESCENT'}; }
    return {status:1};
  },delay:async ()=>{throw Error('UNEXPECTED_RETRY');}});
  assert.equal(attempts,1);
  assert.equal(activation.readRequest(base).error,'CLIENT_NOT_QUIESCENT');
});
test('worker launch failure is persisted and cannot activate',t=>{
  const base = fixture(t);
  assert.throws(()=>activation.requestActivation(base,'rollback','now','rollback',()=>{throw Error('no');}),/WORKER_START_FAILED/);
  assert.equal(activation.readRequest(base).state,'failed');
});
test('a failed switch attempts to restore services without retrying activation',async t=>{
  const base = fixture(t), calls = [];
  const request = activation.requestActivation(base,'rollback','when-idle','rollback',()=>{});
  await run(base,request.id,{runCommand(file,args) {
    calls.push([file,...args]);
    if (file === '/bin/bash') return {status:1,stderr:'switch failed'};
    return {status:0};
  }});
  assert.equal(activation.readRequest(base).error,'RELEASE_ACTIVATION_FAILED');
  assert.equal(calls.filter(c=>c[0] === '/bin/bash').length,1);
  assert.ok(calls.some(c=>c[0] === path.join(base,'bin','codex-status-dev') && c[1] === 'start'));
});

test('interrupted switch recovery rolls back only to the recorded original',async t=>{
  const {recover}=require('../bin/codex-release-worker');
  const base=fixture(t), calls=[];
  activation.writeRequest(base,{id:'request',state:'recovering',originalRelease:'release.previous',originalMobile:true});
  await recover(base,'request',{runCommand(file,args){
    calls.push([file,...args]);
    if(file==='/bin/bash') {
      fs.unlinkSync(path.join(base,'current'));
      fs.symlinkSync(path.join(base,'releases','release.previous'),path.join(base,'current'));
    }
    return {status:0};
  }});
  assert.equal(activation.readRequest(base).error,'RELEASE_INTERRUPTION_ROLLED_BACK');
  assert.ok(calls.some(c=>c[0]==='systemctl'&&c.includes('start')));
});
test('recovery refuses an unexpected previous release without starting services',async t=>{
  const {recover}=require('../bin/codex-release-worker');
  const base=fixture(t), calls=[];
  activation.writeRequest(base,{id:'request',state:'recovering',originalRelease:'release.missing',originalMobile:false});
  await recover(base,'request',{runCommand(file,args){calls.push([file,...args]);return {status:0};}});
  assert.equal(activation.readRequest(base).error,'RELEASE_RECOVERY_REVIEW');
  assert.equal(calls.length,0);
});

test('a stopped recovery can be retried while a running recovery is protected',t=>{
  const base=fixture(t), id='12345678-1234-1234-1234-123456789abc', calls=[];
  activation.writeRequest(base,{id,state:'recovering',originalRelease:'release.previous'});
  assert.throws(()=>activation.recoverActivation(base,id,id,()=> 'active'),/RELEASE_REQUEST_PENDING/);
  const result=activation.recoverActivation(base,id,id,(file,args)=>{
    calls.push([file,...args]); return file==='systemctl'?'inactive':'';
  });
  assert.equal(result.state,'recovering');
  assert.ok(calls[0].some(arg=>arg.includes('-recovery.service')));
  assert.equal(calls[1][0],'systemd-run');
  assert.equal(activation.readRequest(base).originalRelease,'release.previous');
});
