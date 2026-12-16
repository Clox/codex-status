#!/usr/bin/env node
'use strict';
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { linkRelease,readRequest,writeRequest } = require('../lib/codex-release-activation');
const { acquireOperationLock } = require('../lib/codex-operation-lock');
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
async function run(base, id, { runCommand = spawnSync, delay = sleep, now = Date.now } = {}) {
  let request = readRequest(base);
  if (!request || request.id !== id || request.state !== 'requested') throw Error('RELEASE_REQUEST_INVALID');
  const save = changes => { request = {...request,...changes}; writeRequest(base,request); };
  const command = (file,args) => runCommand(file,args,{encoding:'utf8',maxBuffer:1024*1024});
  const beginActivation = () => {
    const unlock = acquireOperationLock(path.join(base,'release-request.lock'));
    try {
      const latest = readRequest(base);
      if (latest?.id !== id || latest.state === 'canceled') return false;
      if (latest?.id !== id || !['requested','waiting'].includes(latest.state)) throw Error('RELEASE_REQUEST_INVALID');
      request = latest; save({state:'activating',error:null}); return true;
    } finally { unlock(); }
  };
  const active = unit => command('systemctl',['--user','is-active','--quiet',unit]).status === 0;
  try {
    const current = linkRelease(base,'current');
    if (!current) throw Error('RELEASE_NOT_CONFIGURED');
    const mobile = active('codex-status-dev-mobile.service');
    const deadline = now() + 24*60*60*1000;
    for (;;) {
      if (!beginActivation()) return;
      const result = command('/bin/bash',[path.join(current,'bin','codex-release-activate.sh'),base,request.selection]);
      if (result.status === 0) break;
      if (request.mode !== 'when-idle' || !String(result.stderr).includes('CLIENT_NOT_QUIESCENT') || now() >= deadline)
        throw Error(String(result.stderr).includes('CLIENT_NOT_QUIESCENT') ? 'CLIENT_NOT_QUIESCENT' : 'RELEASE_ACTIVATION_FAILED');
      save({state:'waiting',error:'CLIENT_NOT_QUIESCENT'});
      await delay(15000);

    }
    const launcher = path.join(base,'bin','codex-status-dev');
    if (command(launcher,['start']).status !== 0) throw Error('RELEASE_START_FAILED');
    if (mobile && command('systemctl',['--user','start','codex-status-dev-mobile.service']).status !== 0)
      throw Error('RELEASE_MOBILE_START_FAILED');
    save({state:'completed',error:null,finishedAt:now()});
  } catch (error) {
    if (readRequest(base)?.id !== id || readRequest(base)?.state === 'canceled') return;
    save({state:'failed',error:/^[A-Z_]+$/.test(error.message) ? error.message : 'RELEASE_ACTIVATION_FAILED',finishedAt:now()});
  }
}
if (require.main === module) {
  const [base,id] = process.argv.slice(2);
  if (!base || !id) process.exit(64);
  run(base,id).catch(()=>{process.exitCode=1;});
}
module.exports = {run};
