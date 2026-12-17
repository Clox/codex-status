#!/usr/bin/env node
'use strict';
// Two bounded real, read-only turns in a new pilot project. Never answers requests.
const fs=require('node:fs'), path=require('node:path'), os=require('node:os'), crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {addProject}=require('../lib/codex-center');
const {clientRequest}=require('../lib/codex-client-bridge');
if(process.argv[2]!=='--confirm-two-readonly-turns') {
  console.error('Requires explicit authorization for two authenticated read-only turns.'); process.exit(64);
}
const base=path.join(os.homedir(),'.local/share/codex-status-dev/state'), store=path.join(base,'store.json');
const rpc=body=>clientRequest(store,body), sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main() {
  const overview=await rpc({action:'overview'});
  let account;
  for(const a of overview.accounts) {
    const info=await rpc({action:'account',accountId:a.id}).catch(()=>null);
    if(info?.account?.type==='chatgpt' && info.limits?.ordinaryUsageAllowed===true) { account=a; break; }
  }
  if(!account) throw Error('NO_VERIFIED_ACCOUNT');
  const parent=path.join(base,'pilot-projects'); fs.mkdirSync(parent,{recursive:true,mode:0o700});
  const project=fs.mkdtempSync(path.join(parent,'queue-')), projectId='queue-pilot-'+crypto.randomUUID();
  execFileSync('git',['init','-q','-b','main',project]);
  execFileSync('git',['-C',project,'-c','user.name=Codex Status Pilot','-c','user.email=pilot@example.test',
    'commit','-q','--allow-empty','-m','Seed read-only queue pilot']);
  addProject({id:projectId,name:'Köprov '+projectId.slice(-8),path:project,developmentBranch:'main'},store);
  const started=await rpc({action:'start',accountId:account.id,projectId,writable:false,requestId:crypto.randomUUID()});
  const fields={accountId:account.id,threadId:started.thread.id};
  console.log(JSON.stringify({projectId,threadId:fields.threadId,readOnly:true}));
  await rpc({action:'send',...fields,text:'Svara endast med ordet Första. Använd inga verktyg.',requestId:crypto.randomUUID()});
  const queue=await rpc({action:'queue/read',...fields});
  await rpc({action:'queue/update',...fields,operation:'add',revision:queue.revision,
    text:'Svara endast med ordet Andra. Använd inga verktyg.'});
  // A fresh RPC connection checks reconnection without resending either turn.
  let reconnected=false;
  for(let i=0;i<180;i++) {
    await sleep(1000);
    const state=await rpc({action:'overview'});
    if(state.pending.some(p=>p.threadId===fields.threadId)) {
      console.log(JSON.stringify({waitingForUser:true,threadId:fields.threadId})); process.exitCode=2; return;
    }
    const q=await rpc({action:'queue/read',...fields});
    const item=q.items.at(-1);
    if(!reconnected) { await rpc({action:'read',...fields}); reconnected=true; }
    if(item?.state==='uncertain') throw Error('QUEUE_DELIVERY_UNCERTAIN');
    if(item?.state==='paused') throw Error('QUEUE_PAUSED_REVIEW_REQUIRED');
    if(item?.state==='sent' && !state.turns[fields.threadId] && state.status[fields.threadId]==='completed') {
      const history=await rpc({action:'read',...fields});
      const users=(history.thread.turns||[]).flatMap(t=>t.items||[]).filter(i=>i.type==='userMessage');
      const result={reconnected,queueSent:true,completed:true,userMessages:users.length};
      console.log(JSON.stringify(result));
      if(users.length<2) process.exitCode=1;
      return;
    }
    if(['failed','interrupted','unknown'].includes(state.status[fields.threadId])) throw Error('TURN_REVIEW_REQUIRED');
  }
  throw Error('PILOT_TIMEOUT_REVIEW_THREAD');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
