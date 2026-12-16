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
const { addProject } = require('../lib/codex-center');
const { createCenterServer } = require('../lib/codex-center-service');
const project = path.join(root,'project'), store = path.join(root,'store.json'), client = path.join(root,'client');
fs.mkdirSync(project);
execFileSync('git',['init','-q',project]);
execFileSync('git',['-C',project,'-c','user.name=Test','-c','user.email=test@example.test','commit','-q','--allow-empty','-m','seed']);
addProject({id:'test',name:'Test',path:project},store);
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
    if (method === 'account/read') return {account:{type:'chatgpt',email:'synthetic@example.test'}};
    if (method === 'account/rateLimits/read') return {ordinaryUsageAllowed:true};
    if (method === 'model/list') return {data:[]};
    if (method === 'thread/start') return {thread:{id:crypto.randomUUID()}};
    if (method === 'thread/read') return {thread:{id:p.threadId,name:'Test thread'}};
    if (method === 'thread/turns/list') return {data:[]};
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
  try { const result=await manager.dispatch(JSON.parse(body)); res.writeHead(200); res.end(JSON.stringify(result)); }
  catch(e) { res.writeHead(400); res.end(JSON.stringify({error:e.message})); }
});
let service, chrome, ws, gateway, tls;
const sleep = ms => new Promise(r=>setTimeout(r,ms));
async function main() {
  const account=await manager.dispatch({action:'register',name:'Synthetic'});
  await manager.dispatch({action:'preference',accountId:account.id});
  await new Promise(r=>bridge.listen(path.join(client,'client.sock'),r));
  service=createCenterServer({port:0,sourceReadOnly:true,storePath:store,
    snapshotReader:()=>({generatedAt:new Date().toISOString()}),
    operations:{view:()=>({generatedAt:new Date().toISOString(),projects:[{id:'test',name:'Test'}],tasks:[],worktrees:[]}),tray:()=>({})}});
  let url=await service.listen();
  if (process.env.MOBILE_GATEWAY) {
    const {createMobileGateway}=require('../lib/codex-mobile-gateway');
    const key=path.join(root,'tls.key'), cert=path.join(root,'tls.crt');
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,
      '-days','1','-subj','/CN=test.ts.net'],{stdio:'ignore'});
    let gatewayPort;
    tls=https.createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},(req,res)=>{
      const proxy=http.request({host:'127.0.0.1',port:gatewayPort,path:req.url,method:req.method,headers:req.headers},
        upstream=>{res.writeHead(upstream.statusCode,upstream.headers);upstream.pipe(res);});
      proxy.on('error',()=>{res.writeHead(502);res.end();});req.pipe(proxy);
    });
    await new Promise(r=>tls.listen(0,'127.0.0.1',r));
    const origin='https://test.ts.net:'+tls.address().port;
    gateway=createMobileGateway({origin,pairingKey:'a'.repeat(64),upstreamPort:Number(new URL(url).port)});
    await new Promise(r=>gateway.listen(0,'127.0.0.1',r)); gatewayPort=gateway.address().port;
    url=origin+'/';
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
    else if(m.method==='Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text);};
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}));});
  await cdp('Runtime.enable');
  if (process.env.MOBILE) await cdp('Emulation.setDeviceMetricsOverride', {
    width:390, height:844, deviceScaleFactor:3, mobile:true
  });
  const evaluate=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails) throw Error(r.exceptionDetails.text); return r.result.value;};
  const wait=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await sleep(100);}throw Error('GUI_TIMEOUT '+expression+' page='+await evaluate("location.href+' '+document.body.innerText.slice(0,200)"));};
  if (process.env.MOBILE_GATEWAY) {
    await wait("!!document.querySelector('input[name=key]')");
    await evaluate("document.querySelector('input[name=key]').value='a'.repeat(64); document.querySelector('form').requestSubmit()");
  }
  await wait("!!document.querySelector('.client-new')");
  if (process.env.MOBILE) {
    assert.equal(await evaluate("document.documentElement.scrollWidth <= window.innerWidth"),true);
    await evaluate("document.querySelector('#mobile-menu').click()");
    assert.equal(await evaluate("document.body.classList.contains('mobile-menu-open')"),true);
    await evaluate("document.querySelector('#mobile-shade').click()");
    assert.equal(await evaluate("document.body.classList.contains('mobile-menu-open')"),false);
  }
  await evaluate("document.querySelector('.client-new select').value='test'; document.querySelector('.client-new select').dispatchEvent(new Event('change')); document.querySelector('.client-new textarea').value='Synthetic task'; document.querySelector('.client-new textarea').dispatchEvent(new Event('input')); document.querySelector('.client-new').requestSubmit()");
  await wait("!!document.querySelector('.client-composer:not([hidden])')");
  const thread=Object.keys(manager.state.threads)[0];
  for(let i=0;i<100&&!manager.turns.has(thread);i++) await sleep(100);
  const turn=manager.turns.get(thread); assert.ok(turn);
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
  await evaluate("document.querySelector('.client-composer textarea').value='Fortsätt försiktigt'; [...document.querySelectorAll('.client-composer button')].find(b=>b.textContent==='Ge instruktion').click()");
  for(let i=0;i<50&&!app.calls.some(c=>c.method==='turn/steer');i++) await sleep(100);
  assert.ok(app.calls.some(c=>c.method==='turn/steer'&&c.params.expectedTurnId===turn));
  await evaluate("[...document.querySelectorAll('.client-composer button')].find(b=>b.textContent==='Avbryt').click()");
  for(let i=0;i<50&&manager.turns.has(thread);i++) await sleep(100);
  assert.equal(manager.status.get(thread),'interrupted');
  await wait("[...document.querySelectorAll('.client-toolbar button')].some(b=>b.textContent==='Återanslut')");
  await evaluate("[...document.querySelectorAll('.client-toolbar button')].find(b=>b.textContent==='Återanslut').click()");
  await sleep(300);
  await evaluate("document.querySelector('.client-composer textarea').value='Beständigt utkast'; document.querySelector('.client-composer textarea').dispatchEvent(new Event('input'))");
  await cdp('Page.reload');
  await wait("document.querySelector('.client-composer textarea')?.value==='Beständigt utkast'");
  await evaluate("[...document.querySelectorAll('.client-shared-draft button')].find(b=>b.textContent==='Spara text').click()");
  const fields={accountId:account.id,threadId:thread};
  for(let i=0;i<50&&(await manager.dispatch({action:'draft/read',...fields})).text!=='Beständigt utkast';i++) await sleep(100);
  assert.equal((await manager.dispatch({action:'draft/read',...fields})).text,'Beständigt utkast');
  await evaluate("document.querySelector('.client-composer textarea').value=''; document.querySelector('.client-composer textarea').dispatchEvent(new Event('input')); [...document.querySelectorAll('.client-shared-draft button')].find(b=>b.textContent==='Hämta text').click()");
  await wait("document.querySelector('.client-composer textarea')?.value==='Beständigt utkast'");
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({gui:true,mobile:!!process.env.MOBILE,gateway:!!process.env.MOBILE_GATEWAY,synthetic:true,questionAnswer:true,declinedApproval:true,steering:true,interruption:true,draftAfterReload:true,sharedDraft:true}));
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(async()=>{
  ws?.close(); chrome?.kill('SIGTERM'); manager.close();
  if(tls) { tls.closeAllConnections(); await new Promise(r=>tls.close(r)); }
  if(gateway) { gateway.closeAllConnections(); await new Promise(r=>gateway.close(r)); }
  await new Promise(r=>bridge.close(r)); if(service) await service.close();
  await sleep(300); fs.rmSync(root,{recursive:true,force:true});
});
