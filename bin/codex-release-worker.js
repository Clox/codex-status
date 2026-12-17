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
  const startServices = (mobile,notifier) => {
    const launcher = path.join(base,'bin','codex-status-dev');
    return command(launcher,['start']).status === 0 &&
      (!mobile || command('systemctl',['--user','start','codex-status-dev-mobile.service']).status === 0) &&
      (!notifier || command('systemctl',['--user','restart','codex-status-dev-notifier.service']).status === 0);
  };
  try {
    const current = linkRelease(base,'current');
    if (!current) throw Error('RELEASE_NOT_CONFIGURED');
    const mobile = active('codex-status-dev-mobile.service');
    const notifier = active('codex-status-dev-notifier.service');
    const previous=linkRelease(base,'previous');
    save({originalRelease:path.basename(current),originalPrevious:previous?path.basename(previous):null,
      originalMobile:mobile,originalNotifier:notifier});
    const deadline = now() + 24*60*60*1000;
    for (;;) {
      if (!beginActivation()) return;
      const result = command('/bin/bash',[path.join(current,'bin','codex-release-activate.sh'),base,request.selection]);
      if (result.status === 0) break;
      const busy = String(result.stderr).includes('CLIENT_NOT_QUIESCENT');
      if (!busy) {
        // The switch may have failed after stopping services. Start the selected current release again.
        const launcher = path.join(base,'bin','codex-status-dev');
        command(launcher,['start']);
        if (mobile) command('systemctl',['--user','start','codex-status-dev-mobile.service']);
        throw Error('RELEASE_ACTIVATION_FAILED');
      }
      if (request.mode !== 'when-idle' || now() >= deadline) throw Error('CLIENT_NOT_QUIESCENT');
      save({state:'waiting',error:'CLIENT_NOT_QUIESCENT'});
      await delay(15000);

    }
    if (!startServices(mobile,notifier)) {
      // The switch completed, but the new installation could not start.
      // Use the same guarded switch to restore the previous release.
      const selected = linkRelease(base,'current');
      const rollback = selected !== current && selected &&
        command('/bin/bash',[path.join(selected,'bin','codex-release-activate.sh'),base,'rollback']).status === 0;
      if (!rollback || linkRelease(base,'current') !== current || !startServices(mobile,notifier))
        throw Error('RELEASE_ROLLBACK_FAILED');
      throw Error('RELEASE_START_FAILED_ROLLED_BACK');
    }
    save({state:'completed',error:null,finishedAt:now()});
  } catch (error) {
    if (readRequest(base)?.id !== id || readRequest(base)?.state === 'canceled') return;
    save({state:'failed',error:/^[A-Z_]+$/.test(error.message) ? error.message : 'RELEASE_ACTIVATION_FAILED',finishedAt:now()});
  }
}
async function recover(base,id,{runCommand=spawnSync,now=Date.now}={}) {
  const request=readRequest(base);
  if (!request || request.id!==id || request.state!=='recovering') throw Error('RELEASE_REQUEST_INVALID');
  const save=(state,error)=>writeRequest(base,{...request,state,error,finishedAt:now()});
  const command=(file,args)=>runCommand(file,args,{encoding:'utf8',maxBuffer:1024*1024});
  try {
    if (!/^release\.[A-Za-z0-9]+$/.test(request.originalRelease || '')) throw Error('RELEASE_RECOVERY_REVIEW');
    const original=path.join(base,'releases',request.originalRelease);
    const current=linkRelease(base,'current');
    if (!current) throw Error('RELEASE_RECOVERY_REVIEW');
    let rolledBack=false;
    if (current!==original) {
      if (linkRelease(base,'previous')!==original) throw Error('RELEASE_RECOVERY_REVIEW');
      if (command('/bin/bash',[path.join(current,'bin','codex-release-activate.sh'),base,'rollback']).status!==0 ||
          linkRelease(base,'current')!==original) throw Error('RELEASE_ROLLBACK_FAILED');
      rolledBack=true;
    } else if (linkRelease(base,'previous')===original) {
      if (!/^release\.[A-Za-z0-9]+$/.test(request.originalPrevious || '')) throw Error('RELEASE_RECOVERY_REVIEW');
      const previous=path.join(base,'releases',request.originalPrevious);
      if (!require('node:fs').existsSync(path.join(previous,'launcher')) ||
          command('flock',['-n',path.join(base,'activation.lock'),'ln','-sfnT',previous,path.join(base,'previous')]).status!==0)
        throw Error('RELEASE_RECOVERY_REVIEW');
    }
    if (command(path.join(base,'bin','codex-status-dev'),['start']).status!==0 ||
        (request.originalMobile && command('systemctl',['--user','start','codex-status-dev-mobile.service']).status!==0) ||
        (request.originalNotifier && command('systemctl',['--user','restart','codex-status-dev-notifier.service']).status!==0))
      throw Error('RELEASE_START_FAILED');
    save('failed',rolledBack?'RELEASE_INTERRUPTION_ROLLED_BACK':'RELEASE_INTERRUPTION_RESTORED');
  } catch(error) {
    save('failed',/^[A-Z_]+$/.test(error.message)?error.message:'RELEASE_RECOVERY_REVIEW');
  }
}
if (require.main === module) {
  const [base,id,mode] = process.argv.slice(2);
  if (!base || !id) process.exit(64);
  (mode==='--recover'?recover(base,id):run(base,id)).catch(()=>{process.exitCode=1;});
}
module.exports = {run,recover};
