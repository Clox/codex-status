'use strict';
const fs = require('node:fs'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const { acquireOperationLock } = require('./codex-operation-lock');
const releases = require('./codex-client-release');
const validId = id => typeof id === 'string' && /^release\.[A-Za-z0-9]+$/.test(id);
function linkRelease(base, name) {
  try {
    const target = fs.realpathSync(path.join(base,name));
    if (path.dirname(target) !== fs.realpathSync(path.join(base,'releases')) ||
        !validId(path.basename(target)) || !fs.statSync(path.join(target,'launcher')).isFile()) return null;
    return target;
  } catch { return null; }
}
function statusPath(base) { return path.join(base,'state','release-activation.json'); }
function readRequest(base) {
  try { return JSON.parse(fs.readFileSync(statusPath(base),'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw Error('RELEASE_STATE_INVALID'); }
}
function writeRequest(base, value) {
  const file = statusPath(base);
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const temp = file + '.' + process.pid;
  fs.writeFileSync(temp, JSON.stringify(value), {mode:0o600});
  fs.renameSync(temp,file);
}
function details(base) {
  if (!base) return { candidates:[], request:null, active:null, rollback:null };
  const candidates = releases.list(base);
  const describe = target => {
    if (!target) return null;
    const id = path.basename(target), known = candidates.find(c=>c.id === id);
    if (known) return known;
    let commit = null;
    try { commit = fs.readFileSync(path.join(target,'commit'),'utf8').trim(); } catch {}
    return {id,commit:/^[a-f0-9]{40,64}$/.test(commit || '') ? commit : null,
      status:'legacy'};
  };
  return {candidates, active:describe(linkRelease(base,'current')),
    rollback:describe(linkRelease(base,'previous')), request:readRequest(base)};
}
function requestActivation(base, selection, mode, confirmation, launch = null) {
  if (!base || !validId(selection) && selection !== 'rollback') throw Error('RELEASE_INVALID');
  if (confirmation !== selection || !['now','when-idle'].includes(mode)) throw Error('RELEASE_CONFIRMATION_REQUIRED');
  const lock = acquireOperationLock(path.join(base,'release-request.lock'));
  try {
    const prior = readRequest(base);
    if (prior && ['requested','waiting','activating','recovering'].includes(prior.state)) {
      // A stale transient unit requires a human to inspect it before another request.
      throw Error('RELEASE_REQUEST_PENDING');
    }
    const current = linkRelease(base,'current');
    if (!current) throw Error('RELEASE_NOT_CONFIGURED');
    const target = selection === 'rollback' ? linkRelease(base,'previous') : path.join(base,'releases',selection);
    if (!target || target === current) throw Error('RELEASE_INVALID');
    if (selection !== 'rollback') releases.verify(base,selection);
    else if (fs.existsSync(path.join(target,'prepared.json'))) releases.verify(base,path.basename(target));
    const request = {id:require('node:crypto').randomUUID(), selection, mode, state:'requested', requestedAt:Date.now()};
    writeRequest(base,request);
    try {
      if (launch) launch(request);
      else execFileSync('systemd-run',['--user','--quiet','--collect','--unit=codex-status-dev-release-' + request.id,
        '--property=Type=exec',process.execPath,path.join(current,'bin','codex-release-worker.js'),base,request.id],
      {timeout:10000,stdio:['ignore','pipe','pipe']});
    } catch {
      writeRequest(base,{...request,state:'failed',error:'RELEASE_WORKER_START_FAILED',finishedAt:Date.now()});
      throw Error('RELEASE_WORKER_START_FAILED');
    }
    return request;
  } finally { lock(); }
}
function cancelActivation(base, id) {
  if (!base) throw Error('RELEASE_NOT_CONFIGURED');
  const lock = acquireOperationLock(path.join(base,'release-request.lock'));
  try {
    const request = readRequest(base);
    if (!request || request.id !== id || request.state !== 'waiting') throw Error('RELEASE_REQUEST_NOT_WAITING');
    const canceled = {...request,state:'canceled',finishedAt:Date.now()};
    writeRequest(base,canceled);
    return canceled;
  } finally { lock(); }
}
function recoverActivation(base, id, confirmation, execute = execFileSync) {
  if (!base || typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || confirmation !== id)
    throw Error('RELEASE_CONFIRMATION_REQUIRED');
  const lock = acquireOperationLock(path.join(base,'release-request.lock'));
  try {
    const request = readRequest(base);
    if (!request || request.id !== id || !['requested','waiting','activating','recovering'].includes(request.state))
      throw Error('RELEASE_REQUEST_INVALID');
    let state;
    try {
      const suffix = request.state === 'recovering' ? '-recovery' : '';
      state = execute('systemctl',['--user','show','codex-status-dev-release-' + id + suffix + '.service',
        '--property=ActiveState','--value'],{encoding:'utf8',timeout:5000,stdio:['ignore','pipe','pipe']}).trim();
    } catch { throw Error('RELEASE_WORKER_STATE_UNKNOWN'); }
    if (!['inactive','failed'].includes(state)) throw Error('RELEASE_REQUEST_PENDING');
    if (['activating','recovering'].includes(request.state)) {
      if (!validId(request.originalRelease)) throw Error('RELEASE_RECOVERY_REVIEW');
      const recovering={...request,state:'recovering',error:null};
      writeRequest(base,recovering);
      try {
        execute('systemd-run',['--user','--quiet','--collect','--unit=codex-status-dev-release-' + id + '-recovery',
          '--property=Type=exec',process.execPath,require.resolve('../bin/codex-release-worker'),base,id,'--recover'],
        {timeout:10000,stdio:['ignore','pipe','pipe']});
      } catch {
        writeRequest(base,{...recovering,error:'RELEASE_RECOVERY_START_FAILED'});
        throw Error('RELEASE_RECOVERY_START_FAILED');
      }
      return recovering;
    }
    const recovered = {...request,state:'failed',error:'RELEASE_WORKER_STOPPED',finishedAt:Date.now()};
    writeRequest(base,recovered);
    return recovered;
  } finally { lock(); }
}
module.exports = {validId,linkRelease,readRequest,writeRequest,details,requestActivation,cancelActivation,recoverActivation};
