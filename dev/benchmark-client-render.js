#!/usr/bin/env node
'use strict';
// Isolated browser benchmark. No live Codex accounts, services or projects.
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const http=require('node:http'), {spawn,execFileSync}=require('node:child_process');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'codex-render-bench-'));
process.env.HOME=root;
for (const k of ['XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_CACHE_HOME','CODEX_HOME']) process.env[k]=path.join(root,k);
const {createCenterServer}=require('../lib/codex-center-service');
const {ClientManager}=require('../lib/codex-client-manager');
const nProjects=Number(process.env.PROJECTS || 300), perProject=Number(process.env.THREADS_PER_PROJECT || 40);
const messages=Number(process.env.MESSAGES || 1200), cycles=Number(process.env.CYCLES || 10);
if (![nProjects,perProject,messages,cycles].every(n=>Number.isSafeInteger(n)&&n>0) ||
    nProjects>1000 || nProjects*perProject>50000 || messages>10000 || cycles>100) throw Error('INVALID_BENCHMARK_SIZE');
const projects=Array.from({length:nProjects},(_,i)=>({id:'project-'+i,name:'Projekt '+i,
  counts:{threads:perProject,running:0,worktrees:0,activeTasks:0,attention:0}}));
const threads=projects.flatMap((p,i)=>Array.from({length:perProject},(_,j)=>({
  accountId:'account',threadId:'thread-'+i+'-'+j,projectId:p.id,title:'Utvecklingsarbete '+i+' / '+j,
  lastStatus:i<10 && j===0?'running':'ready',updatedAt:1700000000000+i*perProject+j
})));
const status=Object.fromEntries(threads.map(t=>[t.threadId,t.lastStatus]));
const turns=Object.fromEntries(threads.filter(t=>t.lastStatus==='running').map(t=>[t.threadId,'turn-'+t.threadId]));
let streamTimer;
function dispatch(body) {
  switch(body.action) {
    case 'overview': {
      if (process.env.FULL_OVERVIEW && body.threadId) {
        const scoped=manager.handle(body), full=manager.handle({action:'overview'});
        return Promise.all([scoped,full]).then(([a,b])=>({...b,live:a.live}));
      }
      return manager.handle(body);
    }
    case 'events': return manager.handle(body);
    case 'inbox/list': return {items:[],unread:0,next:null};
    case 'queue/read': return {items:[],revision:null};
    case 'recovery/list': case 'handoff/list': return [];
    case 'models': return {data:[{model:'test',displayName:'Test',isDefault:true}]};
    case 'modes': return {data:[{mode:'default'}]};
    case 'composer/read': return {revision:null,text:'',images:[],files:[]};
    case 'composer/preferences/read': return {revision:null,values:{}};
    case 'mark-read': return {};
    case 'read': {
      const end=body.cursor?Number(body.cursor):messages, start=Math.max(0,end-(body.limit||30));
      const data=Array.from({length:end-start},(_,i)=>{
        const id=start+i;
        return {id:'turn-'+id,items:[{id:'item-'+id,type:id%2?'agentMessage':'userMessage',
          ...(id%2?{text:'Svar '+id+' '+('Granskning av kod. '.repeat(15))}:
            {content:[{type:'text',text:'Uppgift '+id+' '+('Beskrivning. '.repeat(15))}]})}]};
      });
      return {thread:{id:body.threadId,turns:data},nextCursor:start?String(start):null};
    }
    default: return {};
  }
}
const state=path.join(root,'state'), client=path.join(state,'client'), store=path.join(state,'store.json');
fs.mkdirSync(client,{recursive:true});fs.writeFileSync(path.join(client,'token'),'test');
const manager=new ClientManager({root:client,storePath:store});
manager.epoch='bench'; manager.state.accounts=[{id:'account',name:'Test'}];
manager.state.preferredAccount='account';
manager.state.threads=Object.fromEntries(threads.map(({threadId,...t})=>[threadId,t]));
manager.status=new Map(Object.entries(status)); manager.turns=new Map(Object.entries(turns));
const bridge=http.createServer(async(req,res)=>{
  let data='';for await(const chunk of req)data+=chunk;
  try {const result=await dispatch(JSON.parse(data));res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(result));}
  catch {res.writeHead(400);res.end('{}');}
});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let service, chrome, ws, pending=new Map(), id=0, bytes=0, requests=0;
const requestNames=new Map(), network={};
// Linux process-tree CPU and summed RSS. RSS counts shared pages more than once.
function processSample(rootPid) {
  if(process.platform!=='linux' || !rootPid) return null;
  const rows=[];
  for(const name of fs.readdirSync('/proc')) {
    if(!/^\d+$/.test(name)) continue;
    try {
      const raw=fs.readFileSync('/proc/'+name+'/stat','utf8');
      const f=raw.slice(raw.lastIndexOf(')')+2).trim().split(/\s+/);
      rows.push({pid:Number(name),ppid:Number(f[1]),ticks:Number(f[11])+Number(f[12]),rss:Number(f[21])});
    } catch { /* process exited during sampling */ }
  }
  const children=new Set([rootPid]); let changed=true;
  while(changed) {changed=false;for(const row of rows) if(children.has(row.ppid)&&!children.has(row.pid)) {
    children.add(row.pid);changed=true;
  }}
  const selected=rows.filter(row=>children.has(row.pid));
  return {ticks:selected.reduce((n,r)=>n+r.ticks,0),rssPages:selected.reduce((n,r)=>n+r.rss,0),processes:selected.length};
}
function systemUnits() {
  try {return {ticks:Number(execFileSync('getconf',['CLK_TCK'])),pageBytes:Number(execFileSync('getconf',['PAGESIZE']))};}
  catch {return null;}
}
async function main() {
  await new Promise(r=>bridge.listen(path.join(client,'client.sock'),r));
  service=createCenterServer({port:0,sourceReadOnly:true,snapshotReader:()=>({}),
    storePath:store,operations:{view:()=>({projects,threads:[],tasks:[],worktrees:[],reservations:[],
      preferences:{pinnedThreads:[],pinnedProjects:[],hiddenProjects:[]},generatedAt:new Date().toISOString()}),tray:()=>({})}});
  const url=await service.listen(), profile=path.join(root,'chrome');
  chrome=spawn(process.env.CHROME_BIN || 'google-chrome',['--headless=new','--no-sandbox','--disable-gpu',
    '--disable-dev-shm-usage','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
  const portFile=path.join(profile,'DevToolsActivePort');
  for(let i=0;i<150&&!fs.existsSync(portFile);i++)await sleep(100);
  const port=fs.readFileSync(portFile,'utf8').split('\n')[0];
  const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
  await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);
    if(p)m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}
    else if(m.method==='Network.loadingFinished') {
      bytes+=m.params.encodedDataLength;
      const name=requestNames.get(m.params.requestId) || 'other';
      network[name] ||= {requests:0,bytes:0}; network[name].requests++;network[name].bytes+=m.params.encodedDataLength;
      requestNames.delete(m.params.requestId);
    } else if(m.method==='Network.requestWillBeSent') {
      requests++; const url=new URL(m.params.request.url); let name=url.pathname;
      if(name==='/api/client' && m.params.request.postData) {
        try { const body=JSON.parse(m.params.request.postData); name+=':'+body.action+(body.threadId?':thread':''); } catch {}
      }
      requestNames.set(m.params.requestId,name);
    }};
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});
    ws.send(JSON.stringify({id:n,method,params}));});
  const evaluate=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;};
  const wait=async expression=>{for(let i=0;i<400;i++){if(await evaluate(expression).catch(()=>false))return;await sleep(100);}
    const detail=await evaluate("JSON.stringify({hash:location.hash,notice:document.querySelector('#notice')?.textContent,title:document.title,items:document.querySelectorAll('.client-item').length})").catch(()=>'');
    throw Error('BENCHMARK_TIMEOUT '+expression+' '+detail);};
  const progress=message=>{if(process.env.VERBOSE) console.error(message);};
  const metrics=async()=>Object.fromEntries((await cdp('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
  await cdp('Runtime.enable');await cdp('Performance.enable');await cdp('Network.enable');
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:`window.__longTasks=[];
    try {new PerformanceObserver(list=>{for(const e of list.getEntries())window.__longTasks.push(e.duration);})
      .observe({type:'longtask',buffered:true});}catch {}`});
  if(process.env.MOBILE) await cdp('Emulation.setDeviceMetricsOverride',{
    width:390,height:844,deviceScaleFactor:3,mobile:true});
  if(process.env.THROTTLE) await cdp('Network.emulateNetworkConditions',{
    offline:false,latency:80,downloadThroughput:1250000,uploadThroughput:250000});
  const start=Date.now();await cdp('Page.navigate',{url});await wait("!!document.querySelector('.project-nav-group')");
  const loaded=Date.now(), initial=await metrics();
  progress('Initial navigation loaded');
  await evaluate("location.hash='client?account=account&thread=thread-0-0'");
  await wait("!!document.querySelector('.client-composer:not([hidden])')");
  const opened=Date.now();
  progress('Thread opened');
  const allGroupsStart=Date.now();
  for (;;) {
    const clicked=await evaluate(`(()=>{const b=[...document.querySelectorAll('.project-nav-load')].find(x=>x.textContent.startsWith('Visa fler projekt'));if(!b)return false;b.click();return true})()`);
    if(!clicked)break;
  }
  const allGroupsMs=Date.now()-allGroupsStart;
  progress('All project groups rendered');
  const fullNavDom=await evaluate("({groups:document.querySelectorAll('.project-nav-group').length,rows:document.querySelectorAll('.project-nav-thread').length})");
  let historyPages=0;
  while(historyPages<Math.ceil(messages/30)-1) {
    const before=await evaluate("document.querySelectorAll('.client-item').length");
    const clicked=await evaluate(`(()=>{const b=[...document.querySelectorAll('.client-history button')].find(x=>x.textContent==='Hämta äldre meddelanden');if(!b)return false;b.click();return true})()`);
    if(!clicked)break;
    // A page may finish before the count is sampled, so wait for the button
    // to be enabled and allow the local RPC to complete.
    await wait(`document.querySelectorAll('.client-item').length > ${before}`);historyPages++;
  }
  const hydrated=Date.now();
  progress('History hydrated');
  const historyDom=await evaluate("document.querySelectorAll('.client-item').length");
  streamTimer=setInterval(()=>{for(let i=0;i<Math.min(nProjects,10);i++) {
    const threadId='thread-'+i+'-0', itemId='stream-'+i, delta='En del av svaret. ';
    const live=manager.live.get(threadId) || new Map();
    const previous=live.get(itemId) || {id:itemId,type:'agentMessage',text:''};
    live.set(itemId,{...previous,text:previous.text+delta});manager.live.set(threadId,live);
    manager.emitEvent('account','item/agentMessage/delta',{threadId,turnId:'turn-'+threadId,itemId,delta});
  }},100);
  const samples=[];
  for(let i=0;i<cycles;i++) {
    progress('Navigation cycle '+(i+1));
    const project=nProjects>1 ? (i+1)%2 : 0;
    // Alternate real thread routes, waiting for the selected conversation to
    // finish opening before the next navigation.
    const thread='thread-'+project+'-0';
    await evaluate('location.hash='+JSON.stringify('client?account=account&thread='+thread));
    await wait("!!document.querySelector('.client-composer:not([hidden])') && document.querySelector('.client-context strong')?.textContent==="+
      JSON.stringify('Utvecklingsarbete '+project+' / 0'));
    if((i+1)%5===0) { const sample=await metrics();samples.push({cycle:i+1,heapBytes:sample.JSHeapUsedSize}); }
  }
  const soakSeconds=Number(process.env.SOAK_SECONDS || 0), soak=[];
  if(!Number.isSafeInteger(soakSeconds) || soakSeconds<0 || soakSeconds>600) throw Error('INVALID_SOAK_DURATION');
  if(soakSeconds) {
    const units=systemUnits(), firstProc=processSample(chrome.pid), firstMetrics=await metrics();
    const startSoak=Date.now(), endSoak=startSoak+soakSeconds*1000;
    let cycle=0;
    while(Date.now()<endSoak) {
      await sleep(Math.min(5000,Math.max(0,endSoak-Date.now())));
      const project=nProjects>1 ? (++cycle)%2 : 0, thread='thread-'+project+'-0';
      await evaluate('location.hash='+JSON.stringify('client?account=account&thread='+thread));
      await wait("!!document.querySelector('.client-composer:not([hidden])') && document.querySelector('.client-context strong')?.textContent==="+
        JSON.stringify('Utvecklingsarbete '+project+' / 0'));
      const m=await metrics(), p=processSample(chrome.pid);
      soak.push({elapsedMs:Date.now()-startSoak,heapBytes:m.JSHeapUsedSize,taskSeconds:m.TaskDuration-firstMetrics.TaskDuration,
        browserCpuSeconds:units&&firstProc&&p?(p.ticks-firstProc.ticks)/units.ticks:null,
        browserRssBytes:units&&p?p.rssPages*units.pageBytes:null,networkBytes:bytes,requests});
      progress('Soak checkpoint '+cycle);
    }
  }
  clearInterval(streamTimer);await sleep(1100);
  const end=await metrics();
  await cdp('HeapProfiler.collectGarbage');const gc=await metrics();
  manager.turns.clear();
  for(const [threadId,state] of manager.status) if(state==='running') {
    manager.status.set(threadId,'ready');manager.state.threads[threadId].lastStatus='ready';
  }
  manager.emitEvent('account','client/benchmark-idle',{});
  await sleep(2200);
  const units=systemUnits(), idleProc=processSample(chrome.pid), idleStart=await metrics(), idleAt=Date.now();
  const idleBytes=bytes, idleRequests=requests;
  await sleep(6000);const idleEnd=await metrics(), idleEndProc=processSample(chrome.pid);
  const tasks=await evaluate('window.__longTasks || []');
  console.log(JSON.stringify({synthetic:true,mobile:!!process.env.MOBILE,throttled:!!process.env.THROTTLE,fullOverview:!!process.env.FULL_OVERVIEW,projects:nProjects,threads:threads.length,messages,cycles,soakSeconds,soak,
    loadMs:loaded-start,openMs:opened-loaded,allGroupsMs,fullNavDom,historyDom,historyPages,historyMs:hydrated-opened,
    dom:await evaluate("({nodes:document.querySelectorAll('*').length,messages:document.querySelectorAll('.client-item').length,groups:document.querySelectorAll('.project-nav-group').length})"),
    initialHeapBytes:initial.JSHeapUsedSize,finalHeapBytes:end.JSHeapUsedSize,postGcHeapBytes:gc.JSHeapUsedSize,
    scriptSeconds:end.ScriptDuration-initial.ScriptDuration,taskSeconds:end.TaskDuration-initial.TaskDuration,
    heapSamples:samples,longTasks:{count:tasks.length,maxMs:Math.round(Math.max(0,...tasks))},
    idleWallMs:Date.now()-idleAt,idleTaskSeconds:idleEnd.TaskDuration-idleStart.TaskDuration,
    idleBrowserCpuSeconds:units&&idleProc&&idleEndProc ? (idleEndProc.ticks-idleProc.ticks)/units.ticks : null,
    idleBrowserRssBytes:units&&idleEndProc ? idleEndProc.rssPages*units.pageBytes : null,
    idleNetworkBytes:bytes-idleBytes,idleNetworkRequests:requests-idleRequests,
    networkBytes:bytes,networkRequests:requests,network},null,2));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(async()=>{
  clearInterval(streamTimer);ws?.close();
  if (chrome && chrome.exitCode===null && chrome.signalCode===null) {
    const exited=new Promise(resolve=>chrome.once('exit',resolve));
    chrome.kill('SIGTERM');
    await Promise.race([exited,sleep(5000)]);
    if (chrome.exitCode===null && chrome.signalCode===null) { chrome.kill('SIGKILL'); await exited; }
  }
  bridge.close();if(service)await service.close();
  await fs.promises.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});
});
