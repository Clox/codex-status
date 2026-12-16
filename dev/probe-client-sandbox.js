'use strict';
// Synthetic model, isolated profile, actual client mount namespace.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),os=require('node:os');
const {AppServer}=require('../lib/codex-app-server');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'codex-sandbox-probe-'));
const accountsDir=root+'/accounts', home=accountsDir+'/one', profile=home+'/codex', project=root+'/project';
fs.mkdirSync(profile,{recursive:true});fs.mkdirSync(project);
let server,app,output;
const model=http.createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  const input=JSON.parse(body), names=new Set((input.tools||[]).map(t=>t.name));
  const finished=(input.input||[]).some(i=>i.type==='function_call_output');
  const tool=names.has('shell_command')?['shell_command',{command:'pwd'}]:
    names.has('exec_command')?['exec_command',{cmd:'pwd'}]:names.has('shell')?['shell',{command:['/bin/sh','-c','pwd']}]:null;
  const item=!finished&&tool?{id:'fc',type:'function_call',status:'completed',call_id:'call',name:tool[0],arguments:JSON.stringify(tool[1])}:
    {id:'msg',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'Done',annotations:[]}]};
  const response={id:'resp',object:'response',status:'completed',output:[item],usage:{input_tokens:1,output_tokens:1,total_tokens:2}};
  const events=[{type:'response.created',response:{...response,status:'in_progress',output:[]}},
    {type:'response.output_item.added',output_index:0,item},{type:'response.output_item.done',output_index:0,item},
    {type:'response.completed',response}];
  const data=events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('');
  res.writeHead(200,{'content-type':'text/event-stream'});res.end(data);
});
async function main(){
  await new Promise(r=>model.listen(0,'127.0.0.1',r));
  fs.writeFileSync(profile+'/config.toml','model = "test"\nmodel_provider = "local_test"\n[model_providers.local_test]\nname = "Synthetic"\nbase_url = "http://127.0.0.1:'+model.address().port+'/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n');
  const env={PATH:'/usr/local/bin:/usr/bin:/bin',HOME:home,CODEX_HOME:profile,LANG:'C.UTF-8',
    XDG_CONFIG_HOME:home+'/config',XDG_CACHE_HOME:home+'/cache',XDG_DATA_HOME:home+'/data'};
  app=new AppServer(process.env.CODEX_BIN || process.env.HOME+'/.local/bin/codex',env,home,{accountsDir,home});
  app.on('request',m=>app.reject(m.id));
  app.on('notification',m=>{if(m.method==='item/completed'&&m.params.item?.type==='commandExecution')output=m.params.item;});
  await app.initialize();
  const t=await app.request('thread/start',{cwd:project,sandbox:'workspace-write',approvalPolicy:'on-request',approvalsReviewer:'user'});
  const completion=new Promise(resolve=>{app.on('notification',m=>{if(m.method==='turn/completed')resolve(m.params.turn.status);});});
  await app.request('turn/start',{threadId:t.thread.id,input:[{type:'text',text:'Run pwd'}]});
  const status=await Promise.race([completion,new Promise((_,reject)=>setTimeout(()=>reject(Error('TIMEOUT')),30000).unref())]);
  console.log(JSON.stringify({status,commandStatus:output?.status,exitCode:output?.exitCode,output:output?.aggregatedOutput?.slice(0,500)}));
  if(!output||output.exitCode!==0)process.exitCode=1;
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>{app?.close();model.close();fs.rmSync(root,{recursive:true,force:true});});
