'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { readRegistry } = require('./codex-instances');

const query = `import sqlite3,sys,pathlib,json
db=pathlib.Path(sys.argv[1])/'state_5.sqlite'
c=sqlite3.connect(db.as_uri()+'?mode=ro',uri=True,timeout=1)
c.execute('pragma query_only=on')
r=c.execute('select cwd,rollout_path from threads where id=?',(sys.argv[2],)).fetchone()
print(json.dumps({'cwd':r[0],'rollout':r[1]} if r else None))`;
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
const locations = new Map();
function locate(instanceId, threadId, registry = readRegistry()) {
  if (!validId(instanceId) || !validId(threadId)) throw Error('INVALID_ID');
  const instance = registry.instances.find(i=>i.instanceId===instanceId);
  if (!instance) throw Error('INSTANCE_NOT_FOUND');
  const home=fs.realpathSync(instance.codexHome);
  let row;
  try {
    row=JSON.parse(execFileSync('python3',['-c',query,home,threadId],
      {encoding:'utf8',timeout:4000,maxBuffer:16384,stdio:['ignore','pipe','pipe']}));
  } catch { throw Error('LEGACY_DATABASE_UNAVAILABLE'); }
  if (!row) throw Error('LEGACY_THREAD_NOT_FOUND');
  const roots=['sessions','archived_sessions'].flatMap(n=>{
    try {const p=fs.realpathSync(path.join(home,n)); return p.startsWith(home+path.sep)?[p]:[];} catch {return [];}
  });
  const permitted = p => roots.some(root=>p.startsWith(root+path.sep)) &&
    (p.endsWith('-'+threadId+'.jsonl') || p.endsWith('-'+threadId+'.jsonl.zst'));
  let file;
  try {const p=fs.realpathSync(row.rollout); if (permitted(p) && fs.statSync(p).isFile()) file=p;} catch {}
  // Codex can move or compress rollouts without updating an older indexed path.
  const cacheKey=home+':'+threadId, cached=locations.get(cacheKey);
  if (!file && cached && Date.now()-cached.at<60000) {
    try {const p=fs.realpathSync(cached.file); if(permitted(p) && fs.statSync(p).isFile()) file=p;} catch {}
  }
  const deadline=Date.now()+500;
  let entries=0;
  function find(dir) {
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      if (++entries>100000 || Date.now()>deadline) throw Error('LEGACY_INDEX_TIMEOUT');
      const p=path.join(dir,entry.name);
      if (entry.isFile() && permitted(p)) return p;
      if (entry.isDirectory()) {const match=find(p); if(match) return match;}
    }
    return null;
  }
  if (!file) for (const root of roots) {file=find(root); if(file) break;}
  if (!file) throw Error('LEGACY_ROLLOUT_UNAVAILABLE');
  if (locations.size>=256) locations.delete(locations.keys().next().value);
  locations.set(cacheKey,{file,at:Date.now()});
  return {file,roots,cwd:typeof row.cwd==='string'?row.cwd:null};
}
function visibleItem(line, offset) {
  let obj;
  try {obj=JSON.parse(line);} catch {return null;}
  if (obj.type!=='response_item' || !obj.payload) return null;
  const p=obj.payload;
  if (p.type==='message' && ['user','assistant'].includes(p.role)) {
    const text=(Array.isArray(p.content)?p.content:[]).filter(c=>['input_text','output_text','text'].includes(c.type))
      .map(c=>typeof c.text==='string'?c.text:'').filter(Boolean).join('\n');
    return text ? {id:'legacy-'+offset,role:p.role,text:text.slice(0,100000)} : null;
  }
  if (['function_call','custom_tool_call','local_shell_call'].includes(p.type))
    return {id:'legacy-'+offset,role:'tool',text:typeof p.name==='string'?p.name:'Verktygsanrop'};
  if (['function_call_output','custom_tool_call_output'].includes(p.type) && typeof p.output==='string')
    return {id:'legacy-'+offset,role:'tool',text:p.output.slice(0,16000)};
  return null;
}
function readLegacyHistory(instanceId,threadId,{cursor=null,limit=30,registry}={}) {
  if (!Number.isSafeInteger(limit) || limit<1 || limit>50 ||
      (cursor!==null && (typeof cursor!=='string' || !/^\d{1,15}$/.test(cursor)))) throw Error('INVALID_PAGE');
  const {file,roots,cwd}=locate(instanceId,threadId,registry);
  let buffer,fd;
  try {fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);}
  catch {throw Error('LEGACY_ROLLOUT_UNAVAILABLE');}
  try {
    const actual=fs.realpathSync('/proc/self/fd/'+fd);
    if (actual!==file || !roots.some(root=>actual.startsWith(root+path.sep)) || !fs.fstatSync(fd).isFile())
      throw Error('LEGACY_ROLLOUT_INVALID');
    if (file.endsWith('.zst')) {
      const result=spawnSync('zstd',['-dc'],
        {stdio:[fd,'pipe','pipe'],maxBuffer:128*1024*1024,timeout:15000});
      if (result.status!==0 || result.error) throw Error('LEGACY_COMPRESSED_UNAVAILABLE');
      buffer=result.stdout;
    }
    const size=buffer?buffer.length:fs.fstatSync(fd).size;
    const read=(start,length)=>{
      if(buffer) return buffer.subarray(start,start+length);
      const b=Buffer.alloc(length); const n=fs.readSync(fd,b,0,length,start); return b.subarray(0,n);
    };
    const first=read(0,Math.min(size,262144)).toString('utf8').split('\n',1)[0];
    let meta; try {meta=JSON.parse(first);} catch {throw Error('LEGACY_ROLLOUT_INVALID');}
    if (meta.type!=='session_meta' || meta.payload?.id!==threadId) throw Error('LEGACY_ROLLOUT_INVALID');
    let pos=cursor===null?size:Number(cursor);
    if (!Number.isSafeInteger(pos) || pos<0 || pos>size || (cursor!==null && pos>0 && read(pos-1,1)[0]!==10))
      throw Error('INVALID_PAGE');
    let items=[], carry=Buffer.alloc(0), scanned=0;
    while(pos>0 && items.length<limit) {
      const start=Math.max(0,pos-65536), chunk=read(start,pos-start);
      let end=chunk.length;
      while(end>0) {
        const newline=chunk.lastIndexOf(10,end-1);
        if(newline<0) {carry=Buffer.concat([chunk.subarray(0,end),carry]); end=0; break;}
        const line=Buffer.concat([chunk.subarray(newline+1,end),carry]);
        carry=Buffer.alloc(0);
        const offset=start+newline+1;
        if(line.length<=2*1024*1024 && line.length) {
          const item=visibleItem(line.toString('utf8'),offset);
          if(item) items.push(item);
        }
        end=newline;
        if(items.length>=limit || scanned>=8*1024*1024) {
          pos=start+newline+1; return {items:items.reverse(),nextCursor:pos?String(pos):null,cwd,accountVerified:false};
        }
      }
      scanned+=pos-start; pos=start;
      if(carry.length>16*1024*1024) throw Error('LEGACY_LINE_TOO_LARGE');
    }
    if(pos===0 && carry.length && items.length<limit) {
      const item=visibleItem(carry.toString('utf8'),0); if(item) items.push(item);
    }
    return {items:items.reverse(),nextCursor:pos?String(pos):null,cwd,accountVerified:false};
  } finally {if(fd!=null) fs.closeSync(fd);}
}
let activeWorkers=0;
function runWorker(operation, instanceId, threadId, options={}) {
  if (activeWorkers>=2) return Promise.reject(Error('LEGACY_HISTORY_BUSY'));
  activeWorkers++;
  return new Promise((resolve,reject)=>{
    const worker=new Worker(__filename,{workerData:{operation,instanceId,threadId,options}});
    let done=false;
    const finish=(error,result)=>{
      if(done) return;
      done=true; activeWorkers--; clearTimeout(timer);
      if(error) {void worker.terminate(); reject(error);} else resolve(result);
    };
    const timer=setTimeout(()=>finish(Error('LEGACY_HISTORY_TIMEOUT')),20000);
    worker.once('message',message=>message.error ? finish(Error(message.error)) : finish(null,message.result));
    worker.once('error',()=>finish(Error('LEGACY_HISTORY_UNAVAILABLE')));
    worker.once('exit',()=>{if(!done) finish(Error('LEGACY_HISTORY_UNAVAILABLE'));});
  });
}
if (!isMainThread) {
  try {
    const {operation,instanceId,threadId,options}=workerData;
    const result=operation==='locate' ? locate(instanceId,threadId) : readLegacyHistory(instanceId,threadId,options);
    parentPort.postMessage({result});
  } catch(error) {
    parentPort.postMessage({error:/^[A-Z_]+$/.test(error.message)?error.message:'LEGACY_HISTORY_UNAVAILABLE'});
  }
}
module.exports={locate,readLegacyHistory,visibleItem,runWorker};
