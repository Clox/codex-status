#!/usr/bin/env node
'use strict';
// Run only after explicit approval for one authenticated model turn.
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {spawn,execFileSync}=require('node:child_process');
const {addProject}=require('../lib/codex-center');
const {clientRequest}=require('../lib/codex-client-bridge');
if(process.argv[2]!=='--confirm-one-model-run') {
  console.error('Kräver uttryckligt godkännande: --confirm-one-model-run'); process.exit(64);
}
const base=path.join(os.homedir(),'.local/share/codex-status-dev');
const store=path.join(base,'state/store.json');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let chrome,ws;
async function main() {
  const overview=await clientRequest(store,{action:'overview'});
  let account;
  for(const a of overview.accounts) {
    const info=await clientRequest(store,{action:'account',accountId:a.id}).catch(()=>null);
    if(info?.account?.type==='chatgpt' && info.limits?.ordinaryUsageAllowed!==false) {account=a;break;}
  }
  if(!account) throw Error('NO_AUTHENTICATED_ACCOUNT');
  const parent=path.join(base,'state','pilot-projects'); fs.mkdirSync(parent,{recursive:true,mode:0o700});
  const project=fs.mkdtempSync(path.join(parent,'client-')), id='client-pilot-'+Date.now();
  execFileSync('git',['init','-q','-b','main',project]);
  fs.writeFileSync(path.join(project,'sum.js'),"exports.sum = (a, b) => a - b;\n");
  fs.writeFileSync(path.join(project,'sum.test.js'),"const test = require('node:test');\nconst assert = require('node:assert/strict');\nconst {sum} = require('./sum');\ntest('adds numbers', () => assert.equal(sum(2, 3), 5));\n");
  execFileSync('git',['-C',project,'add','sum.js','sum.test.js']);
  execFileSync('git',['-C',project,'-c','user.name=Codex Status Pilot','-c','user.email=pilot@example.test',
    'commit','-q','-m','Seed isolated pilot project']);
  addProject({id,name:'Codex klientprov '+id,path:project,developmentBranch:'main'},store);
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'status-pilot-browser-'));
  chrome=spawn('google-chrome',['--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,
    '--app=http://127.0.0.1:8767/#client'],{stdio:'ignore'});
  const portFile=path.join(profile,'DevToolsActivePort');
  for(let i=0;i<100&&!fs.existsSync(portFile);i++) await sleep(100);
  if(!fs.existsSync(portFile)) throw Error('BROWSER_START_FAILED');
  const port=fs.readFileSync(portFile,'utf8').split('\n')[0];
  const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  let seq=0; const pending=new Map();
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(!m.id)return;const p=pending.get(m.id);pending.delete(m.id);
    if(m.error)p.reject(Error(m.error.message));else p.resolve(m.result);};
  const evaluate=expression=>new Promise((resolve,reject)=>{const n=++seq;pending.set(n,{
    resolve:r=>r.exceptionDetails?reject(Error('GUI_EVALUATION_FAILED')):resolve(r.result.value),reject});
    ws.send(JSON.stringify({id:n,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}));});
  const wait=async expression=>{for(let i=0;i<150;i++){if(await evaluate(expression))return;await sleep(100);}throw Error('GUI_TIMEOUT');};
  await wait("!!document.querySelector('.client-new')");
  await evaluate(`(()=>{const form=document.querySelector('.client-new'); const project=form.querySelector('select');
    project.value=${JSON.stringify(id)};project.dispatchEvent(new Event('change'));
    const advanced=form.querySelector('details');advanced.open=true;
    const account=form.querySelector('[aria-label="Konto"]');account.value=${JSON.stringify(account.id)};
    account.dispatchEvent(new Event('change'));
    const write=form.querySelector('input[type=checkbox]');write.checked=true;write.dispatchEvent(new Event('change'));
    const prompt=form.querySelector('textarea');prompt.value='Rätta felet i sum.js så att befintligt test passerar. Kör node --test. Gör inga andra ändringar eller externa åtgärder.';
    prompt.dispatchEvent(new Event('input'));return true;})()`);
  // Submit exactly once. No approval or question is answered by this script.
  await evaluate("document.querySelector('.client-new').requestSubmit()");
  console.log(JSON.stringify({submitted:true,project,account:account.name,profile}));
  let thread, notified=false;
  for(let i=0;i<240;i++) {
    await sleep(1000);
    const state=await clientRequest(store,{action:'overview'});
    thread=state.threads.find(t=>t.projectId===id);
    if(!thread)continue;
    if(!notified && state.pending.some(p=>p.threadId===thread.threadId)) {
      notified=true; console.log('Codex väntar på ett uttryckligt svar i det öppna GUI:t.');
    }
    const status=state.status[thread.threadId];
    if(['completed','failed','interrupted','unknown'].includes(status)) {
      const {readStore}=require('../lib/codex-center-store');
      const tree=readStore(store).worktrees.find(w=>w.id===thread.worktreeId && w.projectId===id);
      let verified=false;
      if(status==='completed' && tree) {
        try {
          execFileSync('/usr/bin/bwrap',['--unshare-all','--die-with-parent','--ro-bind','/usr','/usr',
            '--symlink','usr/bin','/bin','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
            '--ro-bind',process.execPath,'/node','--ro-bind',tree.path,'/project','--dev','/dev',
            '--proc','/proc','--tmpfs','/tmp','--chdir','/project','/node','--test'],
            {timeout:30000,stdio:'pipe'});
          verified=true;
        } catch { process.exitCode=1; }
      }
      console.log(JSON.stringify({threadId:thread.threadId,status,worktreeId:thread.worktreeId,isolatedTestPassed:verified})); return;
    }
  }
  console.log(JSON.stringify({timeout:true,threadId:thread?.threadId,workRetained:true}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>{ws?.close(); /* Keep GUI open for manual review. */ chrome?.unref();});
