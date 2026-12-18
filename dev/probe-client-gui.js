#!/usr/bin/env node
'use strict';
// Isolated Chrome + real HTTP bridge and client manager, with synthetic RPC events.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const http = require('node:http'), https = require('node:https'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-gui-probe-'));
process.env.HOME = root;
for (const [k,v] of Object.entries({CODEX_HOME:'codex', XDG_CONFIG_HOME:'config', XDG_CACHE_HOME:'cache', XDG_DATA_HOME:'data'}))
  process.env[k] = path.join(root,v);
const { ClientManager } = require('../lib/codex-client-manager');
const { addProject, createTask, setTaskStatus } = require('../lib/codex-center');
const { createCenterServer } = require('../lib/codex-center-service');
const project = path.join(root,'project'), store = path.join(root,'store.json'), client = path.join(root,'client');
fs.mkdirSync(project);
execFileSync('git',['init','-q',project]);
execFileSync('git',['-C',project,'-c','user.name=Test','-c','user.email=test@example.test','commit','-q','--allow-empty','-m','seed']);
addProject({id:'test',name:'Test',path:project},store);
createTask({id:'review-test',projectId:'test',title:'Granska prov'},store);
setTaskStatus('review-test','review',{},store);
let app;
class Synthetic extends EventEmitter {
  constructor() { super(); app = this; }
  async initialize() {}
  async request(method, p) {
    this.calls ||= []; this.calls.push({method,params:p});
    if (method === 'turn/interrupt') {
      setTimeout(()=>this.emit('notification',{method:'turn/completed',params:{threadId:p.threadId,
        turn:{id:p.turnId,status:'interrupted'}}}),20);
      return {};
    }
    if (method === 'thread/compact/start') {
      const turnId=crypto.randomUUID();
      this.emit('notification',{method:'turn/started',params:{threadId:p.threadId,turn:{id:turnId}}});
      setTimeout(()=>this.emit('notification',{method:'turn/completed',params:{threadId:p.threadId,
        turn:{id:turnId,status:'completed'}}}),20);
      return {};
    }
    if (method === 'account/read') return {account:{type:'chatgpt',email:'synthetic@example.test'}};
    if (method === 'account/rateLimits/read') return {ordinaryUsageAllowed:true};
    if (method === 'model/list') return {data:[{model:'test',displayName:'Test',isDefault:true}]};
    if (method === 'collaborationMode/list') return {data:[{mode:'default'},{mode:'plan'}]};
    if (method === 'thread/start') return {thread:{id:crypto.randomUUID()}};
    if (method === 'thread/read') return {thread:{id:p.threadId,name:'Test thread'}};
    if (method === 'thread/resume') return {thread:{id:p.threadId,status:{type:'idle'}}};
    if (method === 'thread/items/list' && this.largeHistory) {
      const start = Number(p.cursor || 0), end = Math.min(301, start+p.limit);
      return {data:Array.from({length:end-start}, (_,i) => ({turnId:'single',
        item:{id:'saved-'+(300-start-i),type:'agentMessage',text:'Svar '+(300-start-i)}})),
        nextCursor:end<301 ? String(end) : null};
    }
    if (method === 'thread/turns/list' || method === 'thread/items/list') return {data:[]};
    if (method === 'turn/start') return {turn:{id:crypto.randomUUID()}};
    return {};
  }
  respond(id,result) { this.answer = {id,result}; }
  reject(id) { throw Error('Unexpected rejection ' + id); }
  close() {}
}
const manager = new ClientManager({root:client,storePath:store,serverFactory:()=>new Synthetic()});
fs.writeFileSync(path.join(client,'token'),'test-token',{mode:0o600});
const bridge = http.createServer(async (req,res)=>{
  let body=''; for await (const chunk of req) body+=chunk;
  try { const request=JSON.parse(body);
    if (request.action==='overview' && overviewDelay) await sleep(overviewDelay);
    const result=await manager.dispatch(request); res.writeHead(200); res.end(JSON.stringify(result)); }
  catch(e) { res.writeHead(400); res.end(JSON.stringify({error:e.message})); }
});
let service, chrome, ws, gateway, tls, pairingAdmin, networkUnavailable=false, projectPinned=false, overviewDelay=0;
const governanceTasks=[];
const {MobilePairing,listenPairingAdmin}=require('../lib/codex-mobile-pairing');
const pairing=new MobilePairing({root:path.join(root,'mobile'),origin:'https://test.ts.net'});
const sleep = ms => new Promise(r=>setTimeout(r,ms));
async function main() {
  pairingAdmin=listenPairingAdmin(path.join(root,'mobile'),pairing);
  await new Promise(r=>pairingAdmin.once('listening',r));
  const account=await manager.dispatch({action:'register',name:'Synthetic'});
  await manager.dispatch({action:'preference',accountId:account.id});
  await new Promise(r=>bridge.listen(path.join(client,'client.sock'),r));
  service=createCenterServer({port:0,sourceReadOnly:true,storePath:store,
    snapshotReader:()=>({generatedAt:new Date().toISOString()}),
    operations:{view:()=>({generatedAt:new Date().toISOString(),projects:[{id:'test',name:'Test',pinned:projectPinned,counts:{threads:0,running:0,worktrees:0,activeTasks:0,attention:0}}],tasks:[{id:'review-test',projectId:'test',title:'Granska prov',status:'review'}],threads:[],worktrees:[],reservations:[],preferences:{},inventory:{errors:[]},
      governance:{test:{tasks:governanceTasks,readyQueue:governanceTasks.map(t=>t.id),counts:{ready:governanceTasks.length},reviews:[],tests:[],integrations:[],deployments:[],releasePlans:[],reservations:[],handoffs:[]}}}),
      action:body=>{
        if(body.type==='governance-task-create') {
          const task={id:'synthetic-task',title:body.title,status:'ready',priority:body.priority,revision:0,blockers:[],ready:true};
          governanceTasks.push(task); return task;
        }
        assert.equal(body.type,'pin-project'); projectPinned=body.enabled; return {preferences:{pinnedProjects:projectPinned?['test']:[]}};
      },tray:()=>({})}});
  let url=await service.listen();
  if (process.env.MOBILE_GATEWAY) {
    const {createMobileGateway}=require('../lib/codex-mobile-gateway');
    const key=path.join(root,'tls.key'), cert=path.join(root,'tls.crt');
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,
      '-days','1','-subj','/CN=test.ts.net'],{stdio:'ignore'});
    let gatewayPort;
    tls=https.createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},(req,res)=>{
      if(networkUnavailable) { req.socket.destroy(); return; }
      const proxy=http.request({host:'127.0.0.1',port:gatewayPort,path:req.url,method:req.method,headers:req.headers},
        upstream=>{res.writeHead(upstream.statusCode,upstream.headers);upstream.pipe(res);});
      proxy.on('error',()=>{res.writeHead(502);res.end();});req.pipe(proxy);
    });
    await new Promise(r=>tls.listen(0,'127.0.0.1',r));
    const origin='https://test.ts.net:'+tls.address().port;
    pairing.origin=origin;
    gateway=createMobileGateway({origin,pairing,upstreamPort:Number(new URL(url).port)});
    await new Promise(r=>gateway.listen(0,'127.0.0.1',r)); gatewayPort=gateway.address().port;
    const issued=pairing.issue();
    url=origin+'/pair#code='+issued.code.replace('-', '');
  }
  const profile=path.join(root,'chrome');
  chrome=spawn(process.env.CHROME_BIN || 'google-chrome',['--headless=new','--no-sandbox','--disable-gpu',
    '--disable-dev-shm-usage','--remote-debugging-port=0','--user-data-dir='+profile,
    ...(process.env.MOBILE_GATEWAY ? ['--ignore-certificate-errors','--no-proxy-server','--host-resolver-rules=MAP test.ts.net 127.0.0.1'] : []),url],{stdio:'ignore'});
  const portFile=path.join(profile,'DevToolsActivePort');
  for(let i=0;i<100&&!fs.existsSync(portFile);i++) await sleep(100);
  const port=fs.readFileSync(portFile,'utf8').split('\n')[0];
  let pages=[];
  for(let i=0;i<100;i++) { pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json(); if(pages.some(p=>p.type==='page')) break; await sleep(100); }
  ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  let id=0; const pending=new Map(), errors=[];
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}
    else if(m.method==='Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);};
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}));});
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', process.env.MOBILE ? {
    width:Number(process.env.VIEW_WIDTH) || 390, height:Number(process.env.VIEW_HEIGHT) || 844, deviceScaleFactor:3, mobile:true
  } : { width:Number(process.env.VIEW_WIDTH) || 1440, height:Number(process.env.VIEW_HEIGHT) || 900, deviceScaleFactor:1, mobile:false });
  const evaluate=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails) throw Error(r.exceptionDetails.text); return r.result.value;};
  const wait=async expression=>{for(let i=0;i<300;i++){if(await evaluate(expression).catch(()=>false))return;await sleep(100);}throw Error('GUI_TIMEOUT '+expression+' page='+await evaluate("location.pathname+' '+document.body.innerText.slice(0,1000)+' '+document.querySelector('#notice')?.textContent"));};
  const screenshot=async name=>{
    if (!process.env.SCREENSHOT_DIR) return;
    const shot=await cdp('Page.captureScreenshot',{format:'png'});
    fs.mkdirSync(process.env.SCREENSHOT_DIR,{recursive:true});
    fs.writeFileSync(path.join(process.env.SCREENSHOT_DIR,name+'.png'),Buffer.from(shot.data,'base64'));
  };
  if (process.env.MOBILE_GATEWAY) {
    await wait("!!document.querySelector('#pair-code')?.value");
    assert.equal(await evaluate("location.hash"),'');
    await evaluate("document.querySelector('#device-name').value='Testmobil'; document.querySelector('#pair-form').requestSubmit()");
  } else {
    await wait("!!document.querySelector('#navigation .nav-item')");
    await evaluate("location.hash='settings'");
    await wait("[...document.querySelectorAll('button')].some(b=>b.textContent==='Parkoppla mobil och hantera enheter')");
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Parkoppla mobil och hantera enheter').click()");
    await wait("!!document.querySelector('dialog[open]')");
    await evaluate("[...document.querySelectorAll('dialog button')].find(b=>b.textContent==='Skapa engångskod').click()");
    await wait("!!document.querySelector('dialog img')?.src.startsWith('data:image/svg+xml')");
    const issued=await evaluate("document.querySelector('dialog img').nextElementSibling.textContent");
    const token=pairing.exchange(issued,'Testtelefon');
    await evaluate("[...document.querySelectorAll('dialog button')].find(b=>b.textContent==='Stäng').click(); [...document.querySelectorAll('button')].find(b=>b.textContent==='Parkoppla mobil och hantera enheter').click()");
    await wait("[...document.querySelectorAll('dialog button')].some(b=>b.textContent==='Återkalla')");
    await evaluate("[...document.querySelectorAll('dialog button')].find(b=>b.textContent==='Återkalla').click()");
    await evaluate("[...document.querySelectorAll('.tenki-confirm-dialog button')].find(b=>b.textContent==='Återkalla').click()");
    for(let i=0;i<50&&pairing.authenticate(token);i++) await sleep(100);
    assert.equal(pairing.authenticate(token),false);
    await evaluate("[...document.querySelectorAll('dialog button')].find(b=>b.textContent==='Stäng').click(); location.hash='client'");
  }
  await wait("!!document.querySelector('.client-new')");
  await evaluate("location.hash='projects'");
  await wait("location.hash==='#projects' && document.querySelector('#page-title').textContent!=='Codex'");
  await evaluate("location.hash='client'");
  await wait("!!document.querySelector('.client-new')");
  await evaluate("history.back()");
  await wait("location.hash==='#projects'");
  await evaluate("history.forward()");
  await wait("location.hash==='#client' && !!document.querySelector('.client-new')");
  if (process.env.MOBILE_GATEWAY) {
    await evaluate("location.assign('/login')");
    await wait("location.pathname==='/' && !!document.querySelector('.client-new')");
    assert.equal(pairing.list()[0].name,'Testmobil');
    try { await wait("!!navigator.serviceWorker.controller"); }
    catch (error) {
      const state=await cdp('Runtime.evaluate',{expression:"(async()=>{try{const r=await navigator.serviceWorker.register('/mobile-sw.js');return {active:r.active?.state,waiting:r.waiting?.state,installing:r.installing?.state}}catch(e){return String(e)}})()",awaitPromise:true,returnByValue:true});
      throw Error(error.message+' serviceWorker='+JSON.stringify(state.result.value));
    }
    let manifest;
    for(let i=0;i<100;i++) {
      manifest=await cdp('Page.getAppManifest');
      if(manifest.data) break;
      await sleep(100);
    }
    assert.equal(JSON.parse(manifest.data).display,'standalone');
    const cached=await evaluate("(async()=>{const c=await caches.open('codex-status-offline-v3');return (await c.keys()).map(r=>new URL(r.url).pathname)})()");
    assert.ok(cached.includes('/mobile-offline.html'));
    assert.ok(cached.every(p=>!p.startsWith('/api/')));
    await cdp('Network.enable');
    networkUnavailable=true;
    await cdp('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await wait("!document.querySelector('#mobile-connection')?.hidden");
    await cdp('Page.navigate',{url:new URL('/',url).href});
    await wait("document.body?.dataset.offline==='true'");
    networkUnavailable=false;
    await cdp('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    await wait("!!document.querySelector('.client-new')");
    await wait("document.querySelector('#mobile-connection')?.hidden===true");
    await evaluate("document.querySelector('form[action=\"/logout\"]').requestSubmit()");
    await wait("!!document.querySelector('#pair-code')");
    assert.equal(pairing.list().length,0);
    const manual=pairing.issue().code;
    await evaluate("document.querySelector('#pair-code').value="+JSON.stringify(manual)+"; document.querySelector('#pair-form').requestSubmit()");
    await wait("!!document.querySelector('.client-new')");
  }
  await wait("!!document.querySelector('.client-new select option[value=test]')");
  await screenshot(process.env.MOBILE ? 'new-mobile' : 'new-desktop');
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}))");
  await wait("!!document.querySelector('.client-palette[open]')");
  await evaluate("document.querySelector('.client-palette input').value='inkorg'; document.querySelector('.client-palette input').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate("document.querySelector('.client-palette-list button')?.textContent.includes('Visa inkorg')"),true);
  await evaluate("document.querySelector('.client-palette').close()");
  await evaluate("document.querySelector('.project-nav-search').value='Test'; document.querySelector('.project-nav-search').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate("document.querySelector('.project-nav-group')?.textContent.includes('Test')"),true);
  await evaluate("document.querySelector('.project-nav-search').value=''; document.querySelector('.project-nav-search').dispatchEvent(new Event('input'))");
  const narrowLayout=await evaluate("matchMedia('(max-width: 850px)').matches");
  if (narrowLayout) {
    assert.equal(await evaluate("document.documentElement.scrollWidth <= window.innerWidth"),true);
    await evaluate("document.querySelector('#mobile-menu').click()");
    assert.equal(await evaluate("document.body.classList.contains('mobile-menu-open')"),true);
    await screenshot('navigation-mobile');
    await evaluate("document.querySelector('#mobile-shade').click()");
    assert.equal(await evaluate("document.body.classList.contains('mobile-menu-open')"),false);
  }
  await evaluate("document.querySelector('.client-new select').value='test'; document.querySelector('.client-new select').dispatchEvent(new Event('change')); document.querySelector('.client-new textarea').value='Synthetic task'; document.querySelector('.client-new textarea').dispatchEvent(new Event('input')); document.querySelector('.client-new').requestSubmit()");
  await wait("!!document.querySelector('.client-composer:not([hidden])')");
  await wait("document.querySelector('.client-composer textarea')?.value === ''");
  const thread=Object.keys(manager.state.threads)[0];
  for(let i=0;i<100&&!manager.turns.has(thread);i++) await sleep(100);
  const turn=manager.turns.get(thread); assert.ok(turn);
  assert.equal(await evaluate("new URLSearchParams(location.hash.split('?')[1]).has('thread')"),true);
  await evaluate("history.back()");
  await wait("!!document.querySelector('.client-new')");
  app.largeHistory=true;
  await evaluate("history.forward()");
  await wait("!!document.querySelector('.client-composer:not([hidden])')");
  await wait("document.querySelectorAll('.client-history article').length===300");
  await evaluate("document.querySelector('.client-history > button').click()");
  await wait("document.querySelectorAll('.client-history article').length===301");
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.client-history article')].map(a=>a.dataset.messageId)"),
    Array.from({length:301},(_,i)=>'saved-'+i));
  app.largeHistory=false;
  assert.equal(manager.turns.get(thread),turn);
  app.emit('notification',{method:'item/started',params:{threadId:thread,turnId:turn,
    item:{id:'user-synthetic',type:'userMessage',content:[{type:'text',text:'Synthetic task'}]}}});
  app.emit('notification',{method:'item/agentMessage/delta',params:{threadId:thread,turnId:turn,
    itemId:'agent-synthetic',delta:'Jag granskar projektet.'}});
  await wait("document.querySelector('.client-history')?.textContent.includes('Jag granskar projektet.')");
  await screenshot(process.env.MOBILE ? 'conversation-mobile' : 'conversation-desktop');
  app.emit('notification',{method:'item/started',params:{threadId:thread,turnId:turn,
    item:{id:'terminal-synthetic',type:'commandExecution',command:'npm test',status:'inProgress'}}});
  app.emit('notification',{method:'item/completed',params:{threadId:thread,turnId:turn,
    item:{id:'terminal-synthetic',type:'commandExecution',command:'npm test',status:'completed',exitCode:0,
      aggregatedOutput:'Test suite\n  12 passed\n'}}});
  await wait("!!document.querySelector('.client-activity')");
  await evaluate("document.querySelector('.client-activity').open=true");
  await wait("document.querySelector('.client-terminal-output')?.textContent.includes('12 passed')");
  await screenshot(process.env.MOBILE ? 'terminal-mobile' : 'terminal-desktop');
  await evaluate("[...document.querySelectorAll('.client-toolbar button')].find(b=>b.textContent==='Sök').click()");
  await evaluate("document.querySelector('.client-history-search input').value='granskar'; document.querySelector('.client-history-search input').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate("document.querySelector('.client-history-search small').textContent"),'1 träffar');
  await evaluate("[...document.querySelectorAll('.client-history-search button')].find(b=>b.textContent==='Nästa').click(); [...document.querySelectorAll('.client-history-search button')].find(b=>b.textContent==='Stäng').click()");
  assert.equal(await evaluate("document.querySelector('.client-composer').getBoundingClientRect().bottom <= window.innerHeight + 2"),true);
  if (process.env.SCREENSHOT_DIR && process.env.MOBILE) {
    await evaluate("document.querySelector('#mobile-menu').click()");
    await wait("!!document.querySelector('.project-nav-thread')");
    await screenshot('navigation-mobile-active');
    await evaluate("document.querySelector('.workspace-mobile-close').click()");
    await wait("!document.body.classList.contains('mobile-menu-open')");
  }
  if (process.env.WORKSPACE_SCREENSHOT) {
    const shot=await cdp('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(process.env.WORKSPACE_SCREENSHOT,Buffer.from(shot.data,'base64'));
  }
  if (!narrowLayout) {
    assert.equal(await evaluate("document.elementFromPoint(document.querySelector('.workspace-resize').getBoundingClientRect().left + 3, 100)?.classList.contains('workspace-resize')"),true);
    await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:298,y:100,button:'left',clickCount:1});
    await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:350,y:100,button:'left',buttons:1});
    await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:350,y:100,button:'left',clickCount:1});
    assert.equal(await evaluate("document.querySelector('.workspace-resize').getAttribute('aria-valuenow')"),'350');
    await evaluate("document.querySelector('.workspace-toggle').click()");
    assert.equal(await evaluate("document.body.classList.contains('workspace-sidebar-collapsed')"),true);
    await evaluate("document.querySelector('.workspace-toggle').click(); document.querySelector('.workspace-resize').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))");
    assert.equal(await evaluate("document.querySelector('.workspace-resize').getAttribute('aria-valuenow')"),'440');
    await evaluate("document.querySelector('.workspace-resize').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}))");
  }
  app.emit('request',{id:42,method:'item/tool/requestUserInput',params:{threadId:thread,turnId:turn,
    questions:[{id:'q',header:'Val',question:'Vilket?',options:[{label:'A',description:'Första'},{label:'B',description:'Andra'}]}]}});
  await wait("!!document.querySelector('.client-request select')");
  await evaluate("document.querySelector('.client-request select').value='B'; [...document.querySelectorAll('.client-request button')].find(b=>b.textContent==='Svara').click()");
  for(let i=0;i<50&&!app.answer;i++) await sleep(100);
  assert.deepEqual(app.answer,{id:42,result:{answers:{q:{answers:['B']}}}});
  app.emit('request',{id:43,method:'item/commandExecution/requestApproval',params:{
    threadId:thread,turnId:turn,command:'pwd'}});
  await wait("!!document.querySelector('.client-request pre')");
  await cdp('Page.reload');
  await wait("!!document.querySelector('.client-request pre')");
  assert.equal(app.answer.id,42);
  await evaluate("[...document.querySelectorAll('.client-request button')].find(b=>b.textContent==='Neka').click()");
  for(let i=0;i<50&&app.answer?.id!==43;i++) await sleep(100);
  assert.deepEqual(app.answer,{id:43,result:{decision:'decline'}});
  await evaluate("document.querySelector('.client-composer textarea').value='Fortsätt försiktigt'; document.querySelector('.client-composer textarea').dispatchEvent(new Event('input',{bubbles:true})); [...document.querySelectorAll('.client-composer button')].find(b=>b.textContent==='Ge instruktion').click()");
  for(let i=0;i<50&&!app.calls.some(c=>c.method==='turn/steer');i++) await sleep(100);
  assert.ok(app.calls.some(c=>c.method==='turn/steer'&&c.params.expectedTurnId===turn));
  await wait("[...document.querySelectorAll('.client-controls button')].some(b=>b.textContent==='Köa till nästa körning'&&!b.disabled)");
  await evaluate("document.querySelector('.client-composer textarea').value='Nästa uppgift'; document.querySelector('.client-composer textarea').dispatchEvent(new Event('input',{bubbles:true})); [...document.querySelectorAll('.client-controls button')].find(b=>b.textContent==='Köa till nästa körning').click()");
  await wait("!!document.querySelector('.client-queue-row')?.textContent.includes('Nästa uppgift')");
  await evaluate("[...document.querySelectorAll('.client-queue-row button')].find(b=>b.textContent==='Redigera').click(); document.querySelector('.client-queue-row textarea').value='Ändrad uppgift'; document.querySelector('.client-queue-row textarea').dispatchEvent(new Event('input')); [...document.querySelectorAll('.client-queue-row button')].find(b=>b.textContent==='Spara ändring').click()");
  await wait("!!document.querySelector('.client-queue-row')?.textContent.includes('Ändrad uppgift')");
  await evaluate("[...document.querySelectorAll('.client-queue-row button')].find(b=>b.textContent==='Ta bort').click()");
  await wait("!document.querySelector('.client-queue-row')");
  await evaluate("[...document.querySelectorAll('.client-composer button')].find(b=>b.textContent==='Avbryt').click()");
  for(let i=0;i<50&&manager.turns.has(thread);i++) await sleep(100);
  assert.equal(manager.status.get(thread),'interrupted');
  await wait("[...document.querySelectorAll('.client-toolbar button')].some(b=>b.textContent==='Återanslut')");
  await evaluate("[...document.querySelectorAll('.client-toolbar button')].find(b=>b.textContent==='Återanslut').click()");
  await sleep(300);
  await evaluate("document.querySelector('.client-composer textarea').value='Beständigt utkast'; document.querySelector('.client-composer textarea').dispatchEvent(new Event('input'))");
  await cdp('Page.reload');
  await wait("document.querySelector('.client-composer textarea')?.value==='Beständigt utkast'");
  const fields={accountId:account.id,threadId:thread};
  const scope={...fields};
  for(let i=0;i<50&&(await manager.dispatch({action:'composer/read',scope})).text!=='Beständigt utkast';i++) await sleep(100);
  const draft=await manager.dispatch({action:'composer/read',scope});
  assert.equal(draft.text,'Beständigt utkast');
  await manager.dispatch({action:'composer/write',scope,revision:draft.revision,text:'Utkast från annan enhet',images:[],files:[]});
  await evaluate("window.dispatchEvent(new Event('focus'))");
  await wait("document.querySelector('.client-composer textarea')?.value==='Utkast från annan enhet'");
  await wait("!!document.querySelector('.client-controls select[aria-label=\"Arbetsläge\"] option[value=plan]')");
  await evaluate("document.querySelector('.client-controls select[aria-label=\"Arbetsläge\"]').value='plan'; document.querySelector('.client-composer textarea').value='Planera'; document.querySelector('.client-composer').requestSubmit()");
  for(let i=0;i<100&&!manager.turns.has(thread);i++) await sleep(100);
  assert.equal(app.calls.filter(c=>c.method==='turn/start').at(-1).params.collaborationMode.mode,'plan');
  app.emit('notification',{method:'item/completed',params:{threadId:thread,turnId:manager.turns.get(thread),
    item:{type:'plan',id:'plan-test',text:'Testplan'}}});
  app.emit('notification',{method:'turn/completed',params:{threadId:thread,turn:{id:manager.turns.get(thread),status:'completed'}}});
  await cdp('Page.reload');
  await wait("[...document.querySelectorAll('.client-history button')].some(b=>b.textContent==='Implementera planen') && !!document.querySelector('.client-controls select[aria-label=Arbetsläge] option[value=plan]')");
  await evaluate("[...document.querySelectorAll('.client-history button')].find(b=>b.textContent==='Implementera planen').click()");
  await wait("!!document.querySelector('.tenki-confirm-dialog[open]')");
  await evaluate("[...document.querySelectorAll('.tenki-confirm-dialog button')].find(b=>b.textContent==='Implementera').click()");
  if (process.env.MOBILE_GATEWAY) {
    // Creating a writable implementation checkout is not on the gateway allowlist.
    await wait("document.querySelector('#notice')?.textContent.includes('ACTION_NOT_ALLOWED')");
    assert.equal(manager.turns.has(thread),false);
  } else {
    for(let i=0;i<100&&!manager.turns.has(thread);i++) await sleep(100);
    assert.ok(manager.turns.has(thread));
    assert.equal(app.calls.filter(c=>c.method==='turn/start').at(-1).params.collaborationMode.mode,'default');
    app.emit('notification',{method:'turn/completed',params:{threadId:thread,turn:{id:manager.turns.get(thread),status:'completed'}}});
  }
  await wait("!document.querySelector('[data-compact]')?.disabled");
  await evaluate("document.querySelector('[data-compact]').click()");
  await evaluate("[...document.querySelectorAll('.tenki-confirm-dialog button')].find(b=>b.textContent==='Komprimera').click()");
  for(let i=0;i<50&&!app.calls.some(c=>c.method==='thread/compact/start');i++) await sleep(100);
  assert.ok(app.calls.some(c=>c.method==='thread/compact/start'&&c.params.threadId===thread));
  await wait("!!document.querySelector('.project-nav-group-row .project-nav-icon[aria-label^=Projektmeny]')");
  await evaluate("document.querySelector('.project-nav-group-row .project-nav-icon[aria-label^=Projektmeny]').click()");
  await wait("(()=>{const b=[...document.querySelectorAll('.project-nav-menu button')].find(b=>b.textContent==='Fäst projekt'); if(!b)return false; b.click();return true})()");
  for(let i=0;i<50&&!projectPinned;i++) await sleep(100);
  assert.equal(projectPinned,true);
  await wait("[...document.querySelectorAll('.client-inbox button')].some(b=>b.getAttribute('aria-label')?.startsWith('Visa inkorg'))");
  await evaluate("document.querySelector('.client-inbox button').click()");
  await wait("!!document.querySelector('dialog[open]')?.textContent.includes('Gemensam inkorg')");
  await evaluate("[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='Stäng').click()");
  await wait("!!document.querySelector('.client-inbox-preview summary')");
  await evaluate("document.querySelector('.client-inbox-preview summary').click(); [...document.querySelectorAll('.client-inbox button')].find(b=>b.textContent.includes('Granska prov')).click()");
  await wait("!!document.querySelector('dialog[open]')?.textContent.includes('Granska prov')");
  if (!process.env.MOBILE_GATEWAY) {
    await evaluate("[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='Stäng').click(); location.hash='projects?item=test'");
    await wait("!!document.querySelector('#drawer')?.textContent.includes('Öppna projektarbetsyta')");
    await evaluate("[...document.querySelectorAll('#drawer button')].find(b=>b.textContent==='Öppna projektarbetsyta').click()");
    await wait("!!document.querySelector('.governance-drawer')");
    await screenshot('project-workspace');
    await evaluate("[...document.querySelectorAll('.governance-drawer button')].find(b=>b.textContent==='Ny uppgift').click()");
    await wait("!!document.querySelector('dialog.form-dialog[open]')");
    await evaluate("document.querySelector('dialog.form-dialog input').value='Planera prov'; document.querySelector('dialog.form-dialog form').requestSubmit()");
    await wait("!!document.querySelector('.gov-task')?.textContent.includes('Planera prov')");
    assert.equal(governanceTasks.length,1);
    await screenshot('project-workspace-task');
  }
  // Reviewed handoffs must survive initialization of the new composer.
  await evaluate("document.querySelector('dialog[open]')?.close(); location.hash="+JSON.stringify(
    '#client?'+new URLSearchParams({account:account.id,thread})));
  await wait("!!document.querySelector('.client-composer:not([hidden])') && [...document.querySelectorAll('.client-thread-actions button')].some(b=>b.textContent==='Förbered överlämning')");
  await evaluate("[...document.querySelectorAll('.client-thread-actions button')].find(b=>b.textContent==='Förbered överlämning').click()");
  await wait("[...document.querySelectorAll('dialog[open] button')].some(b=>b.textContent==='Spara överlämning'&&!b.disabled)");
  await evaluate("document.querySelector('dialog[open] textarea').value='Granskad överlämning'; [...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='Spara överlämning').click()");
  await wait("document.querySelector('.client-new textarea')?.value==='Granskad överlämning'");
  // An old mount must not navigate after its delayed overview returns.
  await evaluate("document.querySelector('dialog[open]')?.close(); location.hash='projects'");
  await wait("location.hash==='#projects' && !!document.querySelector('#page table')");
  overviewDelay=900;
  await evaluate("location.hash='client'");
  await wait("!!document.querySelector('.client-host .client-layout')");
  await evaluate("location.hash='projects'");
  await wait("location.hash==='#projects'");
  await sleep(1300);
  assert.equal(await evaluate("location.hash"),'#projects');
  overviewDelay=0;
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({gui:true,mobile:!!process.env.MOBILE,gateway:!!process.env.MOBILE_GATEWAY,synthetic:true,history:true,pairing:true,questionAnswer:true,declinedApproval:true,steering:true,interruption:true,draftAfterReload:true,sharedDraft:true}));
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(async()=>{
  ws?.close(); chrome?.kill('SIGTERM'); manager.close();
  if(pairingAdmin) await new Promise(r=>pairingAdmin.close(r));
  if(tls) { tls.closeAllConnections(); await new Promise(r=>tls.close(r)); }
  if(gateway) { gateway.closeAllConnections(); await new Promise(r=>gateway.close(r)); }
  await new Promise(r=>bridge.close(r)); if(service) await service.close();
  await sleep(300); fs.rmSync(root,{recursive:true,force:true});
});
