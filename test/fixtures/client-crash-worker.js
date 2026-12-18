'use strict';
// Synthetic process only. The parent kills this process after durable state is written.
const { ClientManager }=require('../../lib/codex-client-manager');
const { EventEmitter }=require('node:events');
const { randomUUID }=require('node:crypto');
// Keep the isolated worker alive until the parent injects the crash.
process.on('message',()=>{});
class Fake extends EventEmitter {
  async initialize() {}
  async request(method,p) {
    if(method==='model/list') return {data:[{model:'test',isDefault:true}]};
    if(method==='account/read') return {account:{type:'chatgpt',email:'test@example.test'}};
    if(method==='thread/start') return {thread:{id:randomUUID()}};
    if(method==='turn/start') {
      const turn={id:randomUUID()};
      this.emit('notification',{method:'turn/started',params:{threadId:p.threadId,turn}});
      return {turn};
    }
    return {};
  }
  respond() { throw Error('NO_AUTOMATIC_RESPONSE'); }
  reject() {}
  close() {}
}
async function main() {
  let server;
  const m=new ClientManager({root:process.argv[2],storePath:process.argv[3],serverFactory:()=>server=new Fake()});
  const a=await m.dispatch({action:'register',name:'Synthetic'});
  const r=await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start'});
  const fields={accountId:a.id,threadId:r.thread.id};
  await m.dispatch({action:'send',...fields,text:'Synthetic',requestId:'send'});
  server.emit('request',{id:12,method:'item/tool/requestUserInput',params:{...fields,
    turnId:m.turns.get(fields.threadId),questions:[{id:'q',question:'Synthetic question'}]}});
  await m.dispatch({action:'queue/update',...fields,operation:'add',revision:null,text:'Later'});
  process.send(fields,()=>{});
}
main().catch(e=>{process.send({error:e.message});process.exitCode=1;});
