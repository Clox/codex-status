#!/usr/bin/env node
'use strict';
// Read-only visual probe of the local DEV UI. Screenshots contain private data.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process');
const {readStore}=require('../lib/codex-center-store');
const base=path.join(os.homedir(),'.local/share/codex-status-dev');
const project=readStore(path.join(base,'state/store.json')).projects.find(p=>p.name==='codex-status');
if (!project) throw Error('TENKI_PROJECT_NOT_FOUND');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tenki-live-'));
const output=path.join(base,'screenshots','tenki-live');
fs.mkdirSync(output,{recursive:true,mode:0o700});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let chrome,ws;
async function main(){
  chrome=spawn(process.env.CHROME_BIN || 'google-chrome',['--headless=new','--no-sandbox','--disable-gpu',
    '--disable-dev-shm-usage','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
  const portFile=path.join(profile,'DevToolsActivePort');
  for(let i=0;i<150&&!fs.existsSync(portFile);i++) await sleep(100);
  const port=fs.readFileSync(portFile,'utf8').split('\n')[0];
  let page;
  for(let i=0;i<100&&!page;i++) {const list=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();page=list.find(p=>p.type==='page');if(!page)await sleep(100);}
  ws=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
  let seq=0;const pending=new Map();
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(p)m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
  const evaluate=async expression=>(await cdp('Runtime.evaluate',{expression,returnByValue:true})).result.value;
  const wait=async expression=>{for(let i=0;i<300;i++){if(await evaluate(expression).catch(()=>false))return;await sleep(100);}throw Error('LIVE_VIEW_TIMEOUT');};
  await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  for(const [name,hash,ready] of [
    ['conversations','#client',"!!document.querySelector('.project-nav-group')"],
    ['project','#projects?item='+encodeURIComponent(project.id),"!!document.querySelector('dialog[open]')"]]) {
    await cdp('Page.navigate',{url:'http://127.0.0.1:8767/'+hash});await wait(ready);
    if(name==='project') {
      await evaluate("[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='Öppna projektarbetsyta').click()");
      await wait("!!document.querySelector('.governance-drawer[open]')");
    }
    await sleep(500);
    const shot=await cdp('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(output,name+'.png'),Buffer.from(shot.data,'base64'),{mode:0o600});
  }
  console.log(JSON.stringify({readOnly:true,views:2,output}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(async()=>{
  ws?.close();if(chrome&&chrome.exitCode===null&&chrome.signalCode===null){const exit=new Promise(r=>chrome.once('exit',r));chrome.kill('SIGTERM');await Promise.race([exit,sleep(5000)]);if(chrome.exitCode===null&&chrome.signalCode===null){chrome.kill('SIGKILL');await exit;}}
  await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});
});
