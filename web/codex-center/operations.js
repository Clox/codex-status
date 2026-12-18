import { confirmDialog } from './dialogs.mjs';
'use strict';

const $ = id => document.getElementById(id);
const nav = [['client','Codex','◉'],['overview','Översikt','⌂'],['threads','Trådar','◷'],['worktrees','Worktrees','⑂'],
  ['projects','Projekt','▦'],['tasks','Utvecklingsuppgifter','◈'],['accounts','Konton och kvoter','◉'],
  ['instances','Desktop-instanser','▣'],['queue','Arbetskö','☷'],['settings','Inställningar','⚙']];
const labels = { running:'Pågår', completed:'Körning klar', interrupted:'Avbruten', aborted:'Avbruten',
  failed:'Fel', uncertain:'Osäker', unknown:'Okänd', limited:'Kvotbegränsad', ready:'Redo',
  queued:'Köad', 'in-progress':'Pågår', blocked:'Blockerad', review:'För granskning', done:'Färdig',
  cancelled:'Avbruten', clean:'Ren', dirty:'Ändrad', active:'Aktiv', 'needs-review':'Behöver granskning',
  released:'Frigjord', verified:'Verifierad', stale:'Gammal cache', unverified:'Overifierad',
  OFF:'Av', HEADLESS:'Headless', protected:'Skyddad', integrated:'Integrerad', 'not-integrated':'Ej integrerad' };
const status = s => labels[s] || s || 'Okänd';
const kind = s => ['running','ready','done','completed','clean','verified','active','released'].includes(s) ? 'good' :
  ['failed','blocked'].includes(s) ? 'bad' : ['interrupted','aborted','uncertain','dirty','review','needs-review','stale','limited'].includes(s) ? 'warn' : 'dim';
const date = value => value && Number.isFinite(new Date(value).getTime()) ? new Intl.DateTimeFormat('sv-SE',{dateStyle:'short',timeStyle:'short'}).format(new Date(value)) : 'Okänd';
const bytes = value => value == null ? 'Ej mätt' : value < 1048576 ? Math.round(value/1024)+' kB' : (value/1073741824 >= 1 ? (value/1073741824).toFixed(1)+' GB' : (value/1048576).toFixed(1)+' MB');
const remaining = value => {
  if (!value) return 'Okänd tid';
  const minutes = Math.max(0, Math.ceil((Number(value)*1000-Date.now())/60000));
  return Math.floor(minutes/1440)+' d '+Math.floor(minutes%1440/60)+' h '+minutes%60+' min';
};
function el(tag, text, cls) { const n=document.createElement(tag); if(text!=null)n.textContent=String(text); if(cls)n.className=cls; return n; }
function add(parent,...nodes) { for(const n of nodes) if(n) parent.append(n); return parent; }
function btn(text, action, cls='button') { const n=el('button',text,cls); n.type='button'; n.onclick=action; return n; }
function pill(s) { return el('span',status(s),'pill '+kind(s)); }
function link(text, action) { return btn(text,e=>{e.stopPropagation();action();},'link'); }
function notice(message, bad=false) { const n=$('notice'); n.textContent=message; n.className='notice'+(bad?' error':''); clearTimeout(notice.timer); notice.timer=setTimeout(()=>n.classList.add('hidden'),4500); }
let saved={}; try { saved=JSON.parse(localStorage.getItem('codex-operations-ui')||'{}'); } catch {}
const state={page:'overview', filters:{}, ops:null, overview:null, accounts:null, settingsTab:'Allmänt', selected:null, loaded:false};
function persist() { try { localStorage.setItem('codex-operations-ui',JSON.stringify(saved)); } catch {} }
function pagePrefs(page=state.page) { return saved[page] ||= { sort:'', desc:false, page:0, search:'', filters:{}, columns:null, grouped:false }; }
async function request(url, body) {
  const options=body ? {method:'POST',headers:{'content-type':'application/json','x-codex-center-token':state.token},body:JSON.stringify(body)} : {};
  const r=await fetch(url,options); const data=await r.json(); if(!r.ok) throw Error(data.error||'Begäran misslyckades'); return data;
}
async function post(url,body) { try { const result=await request(url,body); await load(false); return result; } catch(e) { notice(e.message,true); throw e; } }
const action = body => post('/api/operations/action',body);
function project(id) { return state.ops?.projects.find(p=>p.id===id); }
function tree(id) { return state.ops?.worktrees.find(w=>w.id===id); }
function task(id) { return state.ops?.tasks.find(t=>t.id===id); }
function thread(id,instance) { return state.ops?.threads.find(t=>t.id===id&&(!instance||t.instanceId===instance)); }
function goto(page, params={}) {
  const q=new URLSearchParams(Object.entries(params).filter(([,v])=>v!=null&&v!==''));
  const hash='#'+page+(q.size?'?'+q:'');
  if(location.hash===hash) route(); else location.hash=hash;
}
function setMobileMenu(open) {
  document.body.classList.toggle('mobile-menu-open',open);
  $('mobile-menu').setAttribute('aria-expanded',String(open)); $('mobile-shade').hidden=!open;
}
function route() {
  setMobileMenu(false);
  const [rawPage,query='']=location.hash.slice(1).split('?');
  const page=rawPage||'client';
  if(state.page==='client' && page==='client' && document.querySelector('.client-host .client-layout')) {
    document.dispatchEvent(new Event('codex-client-route'));
    return;
  }
  state.page=nav.some(n=>n[0]===page)?page:'client';
  const params=new URLSearchParams(query);
  state.filters=Object.fromEntries(params);
  const p=pagePrefs();
  if(['project','instance','status','read','attention','task'].some(key=>params.has(key))) {p.filters={};p.search='';}
  for(const [k,v] of params) if(['project','instance','status','read','attention','task'].includes(k)) p.filters[k]=v;
  if(query) {p.page=0; persist();}
  closeDrawer(); setup(); window.scrollTo(0,params.get('attention')&&state.page==='overview'?0:(query?0:p.scroll||0));
  if(params.get('attention')&&state.page==='overview') $('attention-section')?.scrollIntoView();
  if(params.get('item')&&state.ops) openDetail(state.page,params.get('item'),params.get('instance'));
}
function navigation() {
  const root=$('navigation'); root.replaceChildren();
  document.body.classList.toggle('conversation-workspace',state.page==='client');
  $('mobile-menu').textContent=state.page==='client'?'☰ Projekt och inkorg':'☰ Meny';
  if(state.page==='client') {
    const more=el('details',null,'client-more-nav'); more.append(el('summary','Kontrollcenter'));
    for(const [id,title,icon] of nav.filter(n=>n[0]!=='client')) {
      const b=btn('',()=>goto(id),'nav-item'); add(b,el('span',icon,'nav-icon'),el('span',title)); more.append(b);
    }
    root.append(more);
    return;
  }
  for(const [id,title,icon] of nav) {
    const b=btn('',()=>goto(id),'nav-item'+(state.page===id?' active':''));
    add(b,el('span',icon,'nav-icon'),el('span',title)); root.append(b);
  }
}
function section(title, content) { const n=el('section',null,'section'); add(n,el('h2',title),content); return n; }
function empty(text) { return el('div',text,'empty'); }
function line(label,value) { return add(el('div',null,'detail-line'),el('span',label),el('span',value??'Okänd')); }
function details(title,content) { const n=el('details'); return add(n,el('summary',title),content); }
function relation(title,kind,id,instance) {
  if(!id)return null;
  return link(title||id,()=>openDetail(kind,id,instance));
}
function closeDrawer() { const d=$('drawer'); if(d) {d.close();d.remove();} }
function drawer(title) {
  closeDrawer(); const d=el('dialog',null,'drawer'); d.id='drawer';
  const head=add(el('div',null,'dialog-head'),el('h2',title),btn('Stäng',closeDrawer));
  add(d,head); document.body.append(d); d.addEventListener('close',()=>d.remove()); d.showModal(); return d;
}
function openDetail(type,id,instance) {
  const singular={threads:'threads',worktrees:'worktrees',projects:'projects',tasks:'tasks'};
  const item=type==='threads'?thread(id,instance):type==='worktrees'?tree(id):type==='projects'?project(id):type==='tasks'?task(id):null;
  if(!item||!singular[type]) { notice('Objektet finns inte i den aktuella inventeringen.',true); return; }
  const d=drawer(item.title||item.name||item.branch||'Worktree');
  const box=el('div'); d.append(box);
  if(type==='threads') {
    add(box,line('Status',status(item.activity.state)),line('Aktivitet',item.activity.detail||'Okänd'),
      line('Senaste aktivitet',date(item.lastActivityAt)),line('Lässtatus','Okänd'),line('Desktop-instans',item.instanceName));
    if(item.hookSignal?.description) box.append(line('Senaste hook-signal',item.hookSignal.description+' · '+date(item.hookSignal.at)));
    const coordination=state.ops.coordination?.find(c=>c.threadId===id&&c.instanceId===instance);
    if(coordination) box.append(line('Samordning',({reserved:'Reserverad',linked:'Kopplad', 'project-mismatch':'Projektkonflikt',
      'checkout-observed':'Arbetskopia observerad',unclassified:'Okänd'})[coordination.state]));
    if(item.project) add(box,section('Utvecklingsprojekt',relation(item.project.name,'projects',item.project.id)));
    if(item.desktopProjectName) box.append(line('Desktop-projekt',item.desktopProjectName));
    if(item.inferredProject?.name && item.inferredProject.id!==item.project?.id) box.append(line('Arbetskatalogens projekt',item.inferredProject.name));
    if(item.worktreeId) add(box,section('Worktree',relation(tree(item.worktreeId)?.branch||'Öppna worktree','worktrees',item.worktreeId)));
    if(item.task) add(box,section('Uppgift',relation(item.task.title,'tasks',item.task.id)));
    const controls=el('div',null,'actions');
    add(controls,btn(item.pinned?'Lossa tråd':'Fäst tråd',async()=>{await action({type:'pin-thread',id:item.instanceId+':'+item.id,enabled:!item.pinned});openDetail(type,id,instance);}),
      btn('Öppna i Desktop',()=>{}));
    controls.lastChild.disabled=true; controls.lastChild.title='Profilroutningen är ännu inte verifierad.';
    controls.append(btn('Läs historik i klienten',()=>{
      closeDrawer(); location.hash='client?'+new URLSearchParams({legacy:item.id,instance:item.instanceId});
    }));
    controls.append(btn('Förbered ny konversation',()=>{
      const dialog=el('dialog',null,'form-dialog'), form=el('form');
      const heading=add(el('div',null,'dialog-head'),el('h2','Överlämna äldre tråd'),btn('Stäng',()=>dialog.close()));
      const summary=el('textarea'); summary.rows=9; summary.maxLength=20000; summary.required=true;
      summary.setAttribute('aria-label','Granska sammanfattningen');
      summary.value='Källa: '+(item.title||item.id)+'\nTråd-ID: '+item.id+'\n\nBeskriv arbetet och nästa steg här.';
      const submit=el('button','Öppna ny konversation','button primary'); submit.type='submit';
      form.append(el('p','Den äldre trådens historik och kontobehörighet överförs inte. Redigera sammanfattningen innan du fortsätter.'),summary,submit);
      form.onsubmit=async e=>{
        e.preventDefault();
        try {
          if(localStorage.getItem('codex-legacy-handoff') && !await confirmDialog('Ersätt den sparade överlämningen på den här enheten?',{confirmLabel:'Ersätt'})) return;
          localStorage.setItem('codex-legacy-handoff',JSON.stringify({summary:summary.value,projectId:item.project?.id||null,source:item.id}));
        } catch { notice('Överlämningen kunde inte sparas.',true); return; }
        dialog.close(); closeDrawer();
        const params=new URLSearchParams({new:'1',handoff:'legacy'});
        if(item.project?.id) params.set('project',item.project.id);
        location.hash='client?'+params;
      };
      dialog.append(heading,form); document.body.append(dialog); dialog.onclose=()=>dialog.remove(); dialog.showModal();
    }));
    if(['interrupted','failed','aborted','uncertain'].includes(item.activity.state)) controls.append(btn('Förhandsvisa fortsättning',async()=>{
      const r=await action({type:'preview-resume',id:item.id,instanceId:item.instanceId}); notice(r.reason);
    }));
    d.append(controls);
    d.append(details('Tekniska detaljer',add(el('div'),line('Tråd-ID',item.id),line('Arbetskatalog',item.cwd),
      line('Branch',item.branch),line('Källa',item.activity.source),line('Senaste signal',date(item.activity.observedAtMs)))));
  }
  if(type==='projects') {
    add(d,line('Trådar',item.counts.threads),line('Pågående',item.counts.running),line('Worktrees',item.counts.worktrees),
      line('Aktiva uppgifter',item.counts.activeTasks),line('DEV',item.developmentBranch),line('PROD',item.productionBranch),
      line('Quire',item.quireAdapter==='disabled'?'Frånkopplad':item.quireAdapter));
    const a=el('div',null,'actions');
    a.append(btn('Öppna projektarbetsyta',()=>showGovernance(id),'button primary'));
    for(const [p,label] of [['threads','Trådar'],['worktrees','Worktrees'],['tasks','Uppgifter']]) a.append(btn(label,()=>{closeDrawer();goto(p,{project:id});}));
    add(a,btn(item.pinned?'Lossa projekt':'Fäst projekt',async()=>{await action({type:'pin-project',id,enabled:!item.pinned});openDetail(type,id);}),
      btn(item.hidden?'Visa projekt':'Arkivera i listan',async()=>{await action({type:'hide-project',id,enabled:!item.hidden});openDetail(type,id);}),
      btn('Projektregler',()=>projectForm(item)));
    d.append(a); d.append(details('Tekniska detaljer',add(el('div'),line('Projekt-ID',id),line('Sökväg',item.path),line('Git-common-dir',item.gitCommonDir))));
  }
  if(type==='worktrees') {
    add(d,line('Projekt',project(item.projectId)?.name),line('Branch',item.branch),line('Status',status(item.status)),
      line('Skyddad',item.protected?'Ja':'Nej'),line('Ändrade',item.changes?.trackedChanges??'Okänd'),
      line('Ospårade',item.changes?.untrackedFiles??'Okänd'),line('Konflikter',item.changes?.conflicts??'Okänd'),
      line('Pågående trådar',item.activeThreadCount),line('Senaste trådaktivitet',date(item.lastActivityAt)),
      line('Ej integrerade mot DEV',item.commitsAheadOfDevelopment??'Okänt'),
      line('DEV-integration',status(item.integration?.development?.state)),line('PROD-integration',status(item.integration?.production?.state)),
      line('Arbetskopia',bytes(item.disk?.checkoutBytes)),line('Gemensamma Git-objekt',bytes(item.disk?.gitCommonBytes)),
      line('Diskmätning',item.disk?date(item.disk.at):'Ej mätt'));
    if(item.disk==null) d.append(btn('Mät disk i bakgrunden',async()=>{const r=await action({type:'measure',id});notice(r.started?'Diskmätning startad.':'En mätning pågår eller är cachad.');}));
    if(item.protected) d.append(el('div','Skyddad arbetskopia. Reservation är blockerad.','callout'));
    else d.append(btn('Reservera',()=>reserveForm(item)));
    add(d,section('Projekt',relation(project(item.projectId)?.name,'projects',item.projectId)),
      section('Trådar',add(el('div',null,'actions'),...item.threadIds.map(t=>{const x=thread(t);return x?relation(x.title,'threads',t,x.instanceId):null;}))),
      section('Uppgifter',add(el('div',null,'actions'),...item.taskIds.map(t=>relation(task(t)?.title,'tasks',t)))));
    if(item.reservation) d.append(line('Reservation',status(item.reservation.status)));
    d.append(details('Städgranskning och tekniska detaljer',add(el('div'),line('Sökväg',item.path),line('HEAD',item.head),
      line('Granskning',item.cleanup?.reviewReasons?.join(' · ')||'Ingen bedömning'),line('Radering','Avstängd'))));
  }
  if(type==='tasks') {
    add(d,line('Status',status(item.status)),line('Prioritet',item.priority),line('Beskrivning',item.description),
      line('Granskning',item.status==='review'?'Väntar på granskning':item.status==='done'?'Godkänd':'Ej begärd'),
      line('Ursprung',({manual:'Manuell',cli:'CLI',quire:'Quire',thread:'Tråd',queue:'Arbetskö'})[item.origin||'manual']||'Okänt'));
    add(d,section('Projekt',relation(project(item.projectId)?.name,'projects',item.projectId)),
      section('Worktree',relation(tree(item.worktreeId)?.branch,'worktrees',item.worktreeId)),
      section('Trådar',add(el('div',null,'actions'),...(item.codexThreadIds||[]).map(t=>{const x=thread(t);return x?relation(x.title,'threads',t,x.instanceId):null;}))));
    const a=el('div',null,'actions');
    add(a,btn('Koppla tråd',()=>linkForm(item,'thread')),btn('Koppla worktree',()=>linkForm(item,'worktree')),
      btn('Ändra status',()=>statusForm(item)));
    d.append(a); d.append(details('Tekniska detaljer',add(el('div'),line('Uppgifts-ID',id),line('Quire-ID',item.quireId),line('Uppdaterad',date(item.updatedAt)))));
  }
}
function formDialog(title, fields, submit) {
  const d=el('dialog',null,'form-dialog'), form=el('form');
  add(d,add(el('div',null,'dialog-head'),el('h2',title),btn('Stäng',()=>d.close())),form);
  const inputs={};
  for(const f of fields) {
    const wrap=el('div',null,'field'), label=el('label',f.label), input=el(f.options?'select':f.multiline?'textarea':'input');
    input.name=f.name; input.id='field-'+f.name; label.htmlFor=input.id;
    if(f.options) for(const [value,text] of f.options) {const o=el('option',text);o.value=value;input.append(o);}
    if(f.value!=null) input.value=f.value; if(f.required)input.required=true;
    if(f.placeholder)input.placeholder=f.placeholder;
    inputs[f.name]=input; add(wrap,label,input);form.append(wrap);
  }
  const submitButton=el('button','Spara','button primary');submitButton.type='submit';form.append(submitButton);
  form.onsubmit=async e=>{e.preventDefault();submitButton.disabled=true;try{await submit(Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.value])));d.close();notice('Sparat i DEV.');}catch{}finally{submitButton.disabled=false;}};
  document.body.append(d);d.addEventListener('close',()=>d.remove());d.showModal();
}
function governanceForm(title, fields, submit, after) {
  const d=el('dialog',null,'form-dialog'), form=el('form');
  d.append(add(el('div',null,'dialog-head'),el('h2',title),btn('Stäng',()=>d.close())),form);
  const inputs={};
  for (const f of fields) {
    const wrap=el('label',null,'field'); wrap.append(el('span',f.label));
    const input=el(f.options?'select':f.multiline?'textarea':'input');
    if (f.multi) {input.multiple=true;input.size=Math.min(8,Math.max(3,f.options.length));}
    if (f.options) for (const [value,label] of f.options) {
      const o=el('option',label);o.value=value;o.selected=f.multi?(f.value||[]).includes(value):value===f.value;input.append(o);
    }
    else if (f.value!=null) input.value=f.value;
    if (f.required) input.required=true;
    if (f.max) input.maxLength=f.max;
    if (f.disabled) input.disabled=true;
    inputs[f.name]={input,multi:f.multi,disabled:f.disabled};
    wrap.append(input); form.append(wrap);
  }
  const save=el('button','Fortsätt','button primary');save.type='submit';form.append(save);
  form.onsubmit=async e=>{
    e.preventDefault();save.disabled=true;
    const values={};
    for (const [key,{input,multi,disabled}] of Object.entries(inputs)) {
      if (!disabled) values[key]=multi?[...input.selectedOptions].map(o=>o.value):input.value;
    }
    try {await submit(values);d.close();after?.();}
    catch {} finally {save.disabled=false;}
  };
  document.body.append(d);d.onclose=()=>d.remove();d.showModal();
}
function showGovernance(projectId) {
  const p=project(projectId), g=state.ops?.governance?.[projectId];
  if (!p || !g) {notice('Projektstyrningen är inte tillgänglig.',true);return;}
  const d=drawer('Projektarbetsyta · '+p.name); d.classList.add('governance-drawer');
  const again=()=>showGovernance(projectId);
  const perform=async body=>{await action(body);};
  const form=(title,fields,body)=>governanceForm(title,fields,v=>perform({...body,...v}),again);
  const choices=g.tasks.map(t=>[t.id,t.title]);
  const taskField={name:'taskId',label:'Uppgift',options:[['','Ingen'],...choices]};
  const revision={name:'revision',label:'Git-revision',required:true};
  const priority={name:'priority',label:'Prioritet',options:[['low','Låg'],['normal','Normal'],['high','Hög'],['urgent','Brådskande']],value:'normal'};
  const taskForm=t=>{
    const fields=[{name:'title',label:'Titel',required:true,value:t?.title,max:160},
      {name:'description',label:'Beskrivning',multiline:true,value:t?.description,max:4000},
      {...priority,value:t?.priority||'normal'},
      {name:'dependsOn',label:'Beroenden',multi:true,options:choices.filter(([id])=>id!==t?.id),
        value:t?.dependsOn||[],disabled:!!t&&['in-progress','review'].includes(t.status)}];
    form(t?'Redigera uppgift':'Ny utvecklingsuppgift',fields,t?
      {type:'governance-task-update',id:t.id,revision:t.revision}:
      {type:'governance-task-create',projectId});
  };
  const changeStatus=t=>form('Ändra status · '+t.title,[
    {name:'status',label:'Status',options:[['ready','Redo'],['blocked','Blockerad'],['review','För granskning'],['done','Färdig'],['cancelled','Avbruten']],value:t.status},
    {name:'reason',label:'Kommentar'},
    {name:'confirmation',label:'Vid färdigställande, skriv DONE '+t.id+' och vid avbrott CANCEL '+t.id}
  ],{type:'governance-task-status',id:t.id,revision:t.revision});
  const metrics=el('div',null,'gov-metrics');
  for (const [key,label] of [['ready','Redo'],['blocked','Blockerade'],['inProgress','Pågår'],['review','Granskning'],['done','Färdiga']]) {
    const m=el('div',null,'gov-metric');m.append(el('strong',g.counts?.[key]||0),el('span',label));metrics.append(m);
  }
  d.append(metrics);
  const tools=el('div',null,'actions gov-actions');
  tools.append(btn('Ny uppgift',()=>taskForm(), 'button primary'),
    btn('Registrera testresultat',()=>form('Registrera manuellt testresultat',[taskField,revision,
      {name:'commandLabel',label:'Test eller kommando (körs inte)',required:true,max:300},
      {name:'result',label:'Resultat',options:[['passed','Godkänt'],['failed','Underkänt'],['unknown','Okänt']]},
      {name:'summary',label:'Sammanfattning',multiline:true,max:500}],{type:'governance-test',projectId})),
    btn('Verifiera integration',()=>form('Kontrollera Git-ancestry',[revision,
      {name:'targetBranch',label:'Målgren',required:true,value:p.developmentBranch}],{type:'governance-verify-integration',projectId})),
    btn('Registrera driftsättning',()=>form('Registrera manuellt driftsättningsresultat',[
      {name:'environment',label:'Miljö',required:true},{...revision,required:false},
      {name:'state',label:'Status',options:[['prepared','Förberedd'],['deployed','Driftsatt'],['failed','Misslyckad'],['unknown','Okänd']]},
      {name:'note',label:'Kommentar'}],{type:'governance-deployment',projectId})));
  d.append(tools);
  const section=(title,content)=>{const s=el('section',null,'gov-section');s.append(el('h3',title),content);d.append(s);};
  const taskList=el('div',null,'gov-list');
  const order=new Map(g.readyQueue.map((id,i)=>[id,i]));
  for (const t of [...g.tasks].sort((a,b)=>(order.get(a.id)??1e6)-(order.get(b.id)??1e6))) {
    const card=el('article',null,'gov-task');
    card.append(add(el('div',null,'gov-task-head'),el('strong',t.title),pill(t.status)));
    card.append(el('small',[t.priority,t.ready?'Klar att tilldelas':'',...(t.blockers||[]).map(b=>'Väntar på '+b.title)].filter(Boolean).join(' · ')));
    if (t.description) card.append(el('p',t.description));
    const controls=el('div',null,'actions');
    if (!['done','cancelled'].includes(t.status)) controls.append(btn('Redigera',()=>taskForm(t)),btn('Ändra status',()=>changeStatus(t)));
    controls.append(btn('Överlämna',()=>form('Strukturerad överlämning',[
      {name:'summary',label:'Lägesbeskrivning',multiline:true,required:true,max:500},
      {name:'nextSteps',label:'Nästa steg',multiline:true,required:true,max:500},
      {name:'threadId',label:'Avsändartråd',options:[['','Ingen'],...(t.codexThreadIds||[]).map(id=>[id,id])]}
    ],{type:'governance-handoff',projectId,taskId:t.id})));
    if (t.worktreeId) controls.append(btn('Arbetskopia',()=>openDetail('worktrees',t.worktreeId)));
    card.append(controls);taskList.append(card);
  }
  if (!g.tasks.length) taskList.append(el('p','Inga uppgifter ännu. Skapa en för att börja planera arbetet.'));
  section('Uppgifter och arbetskö',taskList);
  const handoffs=el('div',null,'gov-list');
  for (const h of g.handoffs) {
    const row=el('article',null,'gov-task');
    row.append(el('strong',h.summary),el('p','Nästa steg · '+h.nextSteps),el('small',h.status||'Överlämning'));
    if (h.status==='pending') row.append(btn('Bekräfta mottagare',()=>form('Bekräfta överlämning',[
      {name:'recipientThreadId',label:'Mottagartråd',required:true}
    ],{type:'governance-handoff-accept',id:h.id})));
    handoffs.append(row);
  }
  if (!g.handoffs.length) handoffs.append(el('p','Inga överlämningar registrerade.'));
  section('Överlämningar',handoffs);
  const evidence=el('div',null,'gov-list');
  for (const [label,records] of [['Granskning',g.reviews],['Test',g.tests],['Integration',g.integrations],
    ['Driftsättning',g.deployments],['Releaseplan',g.releasePlans],['Reservation',g.reservations]]) {
    for (const r of records || []) {
      const row=el('div',null,'gov-record');
      row.append(el('strong',label),el('span',[r.commandLabel,r.targetBranch,r.environment,r.revision,r.result||r.state||r.status,r.source].filter(Boolean).join(' · ')));
      evidence.append(row);
    }
  }
  if (!evidence.childNodes.length) evidence.append(el('p','Inga bevis eller releasemanifest registrerade.'));
  section('Granskning och leverans',evidence);
  d.append(btn('Kontrollera release',()=>governanceForm('Kontrollera release',[
    revision,{name:'targetBranch',label:'Målgren (valfritt)',value:p.developmentBranch},
    {name:'taskIds',label:'Uppgifter',options:choices,multi:true,required:true}
  ],async values=>{
    const check=await action({type:'governance-release-check',projectId,...values});
    const message=[...(check.blockers||[]),...(check.warnings||[])].join('\n');
    if (check.blockers?.length) {notice('Release blockerad: '+message,true);return;}
    if (await confirmDialog('Förbered endast ett manifest?\n'+message,{confirmLabel:'Förbered'}))
      await action({type:'governance-release-prepare',projectId,...values});
  },again)));
}

const projectOptions = () => state.ops.projects.map(p=>[p.id,p.name]);
function projectForm(p) {
  if(p) return formDialog('Projektregler',[{name:'developmentBranch',label:'Kanonisk utvecklingsgren',value:p.developmentBranch},
    {name:'productionBranch',label:'Produktionsgren',value:p.productionBranch}],v=>action({type:'project-settings',id:p.id,...v}));
  formDialog('Lägg till projekt',[{name:'id',label:'Projekt-ID',required:true},{name:'name',label:'Namn',required:true},
    {name:'path',label:'Git-repository',required:true}],v=>post('/api/projects',v));
}
function taskForm() {
  formDialog('Ny utvecklingsuppgift',[{name:'projectId',label:'Projekt',options:projectOptions(),required:true},
    {name:'title',label:'Titel',required:true},{name:'description',label:'Beskrivning',multiline:true},
    {name:'quireId',label:'Quire-ID (valfritt)'},{name:'priority',label:'Prioritet',value:'normal',
      options:[['low','Låg'],['normal','Normal'],['high','Hög'],['urgent','Brådskande']]}],
  v=>post('/api/tasks',{...v,quireId:v.quireId||null,origin:'manual'}));
}
function linkForm(t,what) {
  const opts=what==='thread'?state.ops.threads.filter(x=>!x.task||x.task.id===t.id).map(x=>[x.id,(x.title||x.id)+' · '+x.instanceName]):
    state.ops.worktrees.filter(x=>x.projectId===t.projectId).map(x=>[x.id,x.branch||x.path]);
  formDialog(what==='thread'?'Koppla befintlig tråd':'Koppla worktree',[{name:'id',label:what==='thread'?'Tråd':'Worktree',options:opts,required:true}],
    v=>post('/api/tasks/'+encodeURIComponent(t.id)+'/'+(what==='thread'?'link-thread':'assign-worktree'),
      what==='thread'?{threadId:v.id}:{worktreeId:v.id}));
}
function statusForm(t) {
  formDialog('Ändra uppgiftsstatus',[{name:'status',label:'Status',options:[['ready','Redo'],['blocked','Blockerad'],
    ['review','För granskning'],['done','Färdig'],['cancelled','Avbruten']]},{name:'reason',label:'Kommentar'},
    {name:'confirmation',label:'Bekräftelse vid färdig/avbruten',placeholder:'DONE eller CANCEL följt av uppgifts-ID'}],
    v=>post('/api/tasks/'+encodeURIComponent(t.id)+'/status',v));
}
function reserveForm(w) {
  formDialog('Reservera arbetskopia',[{name:'taskId',label:'Uppgift',options:[['','Ingen uppgift'],...state.ops.tasks.filter(t=>t.projectId===w.projectId).map(t=>[t.id,t.title])]}],
    v=>post('/api/worktrees/'+encodeURIComponent(w.id)+'/reserve',{taskId:v.taskId||null}));
}

const columns = {
  threads:[
    ['title','Tråd',t=>t.title||'Namnlös',t=>t.title||t.id],
    ['project','Projekt',t=>relation(t.project?.name,'projects',t.project?.id)||t.project?.name||'Okänt',t=>t.project?.name||''],
    ['instance','Instans',t=>t.instanceName,t=>t.instanceName],
    ['status','Status',t=>pill(t.activity.state),t=>status(t.activity.state)],
    ['activity','Aktivitet',t=>t.activity.detail||'Okänd',t=>t.activity.detail||''],
    ['time','Senast',t=>date(t.lastActivityAt),t=>t.lastActivityAt||0],
    ['read','Lässtatus',()=> 'Okänd',()=> 'Okänd'],
    ['attention','Uppmärksamhet',t=>t.attention?.length?'Behöver hanteras':'Ingen verifierad',t=>t.attention?.length||0],
    ['task','Uppgift',t=>t.task?relation(t.task.title,'tasks',t.task.id):'—',t=>t.task?.title||''],
    ['worktree','Worktree',t=>t.worktreeId?relation(tree(t.worktreeId)?.branch||'Worktree','worktrees',t.worktreeId):'—',t=>t.worktreeId||'']
  ],
  worktrees:[
    ['branch','Branch',w=>w.branch||'Frikopplad HEAD',w=>w.branch||''],
    ['project','Projekt',w=>relation(project(w.projectId)?.name,'projects',w.projectId),w=>project(w.projectId)?.name||''],
    ['status','Git-status',w=>pill(w.status),w=>w.status],
    ['changes','Ändringar',w=>((w.changes?.trackedChanges??'?')+' ändrade · '+(w.changes?.untrackedFiles??'?')+' ospårade'),w=>w.changes?.trackedChanges||0],
    ['protection','Skydd',w=>w.protected?pill('protected'):'—',w=>Number(w.protected)],
    ['task','Uppgift',w=>w.taskIds?.length?relation(task(w.taskIds[0])?.title,'tasks',w.taskIds[0]):'—',w=>w.taskIds?.length||0],
    ['threads','Trådar',w=>String(w.threadIds?.length||0),w=>w.threadIds?.length||0],
    ['reservation','Reservation',w=>w.reservation?pill(w.reservation.status):'—',w=>w.reservation?.status||''],
    ['integration','DEV / PROD',w=>status(w.integration?.development?.state)+' / '+status(w.integration?.production?.state),w=>w.integration?.development?.state||''],
    ['disk','Arbetskopia',w=>bytes(w.disk?.checkoutBytes),w=>w.disk?.checkoutBytes||0]
  ],
  projects:[
    ['name','Projekt',p=>p.name,p=>p.name],
    ['threads','Trådar',p=>p.counts.threads,p=>p.counts.threads],
    ['running','Pågående',p=>p.counts.running,p=>p.counts.running],
    ['worktrees','Worktrees',p=>p.counts.worktrees,p=>p.counts.worktrees],
    ['tasks','Aktiva uppgifter',p=>p.counts.activeTasks,p=>p.counts.activeTasks],
    ['attention','Uppmärksamhet',p=>p.counts.attention,p=>p.counts.attention],
    ['branches','DEV / PROD',p=>(p.developmentBranch||'Okänd')+' / '+(p.productionBranch||'Okänd'),p=>p.developmentBranch||''],
    ['quire','Quire',p=>p.quireAdapter==='disabled'?'Frånkopplad':p.quireAdapter,p=>p.quireAdapter]
  ],
  tasks:[
    ['title','Uppgift',t=>t.title,t=>t.title],
    ['project','Projekt',t=>relation(project(t.projectId)?.name,'projects',t.projectId),t=>project(t.projectId)?.name||''],
    ['status','Status',t=>pill(t.status),t=>t.status],
    ['priority','Prioritet',t=>({low:'Låg',normal:'Normal',high:'Hög',urgent:'Brådskande'})[t.priority]||t.priority,t=>['low','normal','high','urgent'].indexOf(t.priority)],
    ['time','Uppdaterad',t=>date(t.updatedAt),t=>Date.parse(t.updatedAt)||0],
    ['worktree','Worktree',t=>t.worktreeId?relation(tree(t.worktreeId)?.branch,'worktrees',t.worktreeId):'—',t=>t.worktreeId||'']
  ]
};
const defaults={threads:['title','project','instance','status','time'],worktrees:['branch','project','status','changes','protection','task'],
  projects:['name','threads','running','worktrees','tasks','attention'],tasks:['title','project','status','priority','time']};
const states={threads:['running','completed','interrupted','aborted','failed','uncertain','unknown','limited'],
  worktrees:['clean','dirty','unknown','protected'],tasks:['queued','ready','in-progress','blocked','review','done','cancelled']};
const statusLabel = s => s==='protected'?'Skyddad':status(s);
function makeSelect(label, options, value, onChange) {
  const field=el('label',null,'field'); add(field,el('span',label),el('span'));
  field.lastChild.remove();
  const select=el('select'); select.setAttribute('aria-label',label);
  for(const [v,t] of options) {const opt=el('option',t);opt.value=v;select.append(opt);}
  select.value=value||''; select.onchange=()=>onChange(select.value); field.append(select);return field;
}
function setup() {
  document.dispatchEvent(new Event('codex-client-unmount'));
  $('client-navigation').replaceChildren();
  navigation();
  const name=state.page==='client'?'Konversationer':nav.find(n=>n[0]===state.page)[1];
  $('page-title').textContent=name;
  document.title='Tenki DEV · '+name;
  document.querySelector('.brand strong').textContent='Tenki DEV';
  document.querySelector('.brand small').textContent='Separat datalager';
  $('mode-badge').textContent=state.page==='client'?'DEV · Codex-klient':'DEV · skrivskyddade källor'; $('mode-badge').className='badge readonly';
  $('service-label').textContent='DEV · lokal klient'; $('service-dot').classList.add('online');
  const root=$('page');root.replaceChildren();
  if(!state.ops) {root.append(empty('Läser lokala data…'));return;}
  if(state.page==='client') {
    const host=el('div',null,'client-host'); root.append(host);
    import('/client.js').then(m=>{if(host.isConnected)m.mountClient(host, { request, data:()=>state.ops, notice, navigationHost:$('client-navigation') });})
      .catch(e=>notice(e.message,true));
    return;
  }
  if(columns[state.page]) setupTable(root);
  else {const content=el('div');content.id='content';root.append(content);}
  renderData();
}
function setupTable(root) {
  const page=state.page, p=pagePrefs();
  const actions=el('div',null,'actions');
  if(page==='projects') add(actions,btn('Lägg till projekt',()=>projectForm()),btn('Inventera igen',async()=>{const r=await action({type:'refresh'});notice(r.started?'Inventering startad.':'Inventering pågår.');}));
  if(page==='tasks') actions.append(btn('Ny utvecklingsuppgift',taskForm,'button primary'));
  if(page==='worktrees') add(actions,btn('Inventera igen',async()=>{const r=await action({type:'refresh'});notice(r.started?'Inventering startad.':'Inventering pågår.');}),
    btn('Registrera befintlig worktree',()=>formDialog('Registrera worktree',[
      {name:'projectId',label:'Projekt',options:projectOptions(),required:true},{name:'path',label:'Sökväg',required:true}],
      v=>post('/api/worktrees/register',v))));
  if(actions.childNodes.length)root.append(actions);
  const summary=el('div',null,'hint');summary.id='table-summary';root.append(summary);
  const bar=el('div',null,'toolbar');
  const search=el('input');search.type='search';search.placeholder='Sök '+nav.find(n=>n[0]===page)[1].toLowerCase();search.value=p.search||'';search.className='search';
  search.setAttribute('aria-label','Fritextsökning');
  let timer;search.oninput=()=>{p.search=search.value;p.page=0;persist();clearTimeout(timer);timer=setTimeout(renderData,120);};
  bar.append(search);
  function filter(key,label,options) {
    bar.append(makeSelect(label,[['','Alla'],...options],p.filters[key],v=>{p.filters[key]=v;p.page=0;persist();renderData();}));
  }
  if(page!=='projects')filter('project','Projekt',state.ops.projects.map(x=>[x.id,x.name]));
  if(page==='threads')filter('instance','Instans',(state.overview?.instances||[]).map(x=>[x.id,x.name]));
  if(states[page])filter('status','Status',states[page].map(x=>[x,statusLabel(x)]));
  if(page==='threads') {
    filter('read','Lässtatus',[['unknown','Okänd']]);
    filter('attention','Uppmärksamhet',[['1','Behöver hanteras'],['0','Ingen aktuell']]);
  }
  if(page==='projects') {
    p.filters.hidden ||= '0';
    bar.append(makeSelect('Arkiv',[['0','Aktiva'],['1','Arkiverade'],['all','Alla']],p.filters.hidden,
      v=>{p.filters.hidden=v;p.page=0;persist();renderData();}));
  }
  if(page==='worktrees') {
    filter('protection','Skydd',[['1','Skyddade'],['0','Övriga']]);
    bar.append(btn(p.grouped?'Visa tabell':'Gruppera per projekt',e=>{p.grouped=!p.grouped;persist();e.currentTarget.textContent=p.grouped?'Visa tabell':'Gruppera per projekt';renderData();}));
  }
  const col=details('Kolumner',el('div'));col.className='columns';
  const inner=col.lastChild;
  for(const [key,label] of columns[page]) {
    const l=el('label'), c=el('input');c.type='checkbox';c.checked=(p.columns||defaults[page]).includes(key);
    c.onchange=()=>{const current=new Set(p.columns||defaults[page]);if(c.checked)current.add(key);else current.delete(key);
      if(!current.size){c.checked=true;return;}p.columns=columns[page].map(x=>x[0]).filter(k=>current.has(k));persist();renderData();};
    add(l,c,document.createTextNode(' '+label));inner.append(l);
  }
  bar.append(col,btn('Rensa filter',()=>{p.search='';p.filters={};p.page=0;persist();setup();}));
  root.append(bar);
  const content=el('div');content.id='content';root.append(content);
}
function rowText(page,r) {
  if(page==='threads')return [r.title,r.project?.name,r.instanceName,r.cwd,r.branch,r.id].join(' ');
  if(page==='worktrees')return [r.branch,project(r.projectId)?.name,r.path,...(r.taskIds||[])].join(' ');
  if(page==='projects')return [r.name,r.id,r.path].join(' ');
  return [r.title,r.id,r.description,project(r.projectId)?.name].join(' ');
}
function filteredRows(page,p) {
  let rows=state.ops[page].slice();
  const f=p.filters||{}, q=(p.search||'').trim().toLocaleLowerCase('sv-SE');
  if(q)rows=rows.filter(r=>rowText(page,r).toLocaleLowerCase('sv-SE').includes(q));
  if(f.project)rows=rows.filter(r=>(page==='projects'?r.id:page==='threads'?r.project?.id:r.projectId)===f.project);
  if(f.instance&&page==='threads')rows=rows.filter(r=>r.instanceId===f.instance);
  if(f.status)rows=rows.filter(r=>(page==='threads'?r.activity.state:r.status)===f.status||(f.status==='protected'&&r.protected));
  if(f.attention&&page==='threads')rows=rows.filter(r=>Boolean(r.attention?.length)===(f.attention==='1'));
  if(f.read&&page==='threads'&&f.read!=='unknown')rows=[];
  if(page==='projects')rows=rows.filter(r=>f.hidden==='all'?true:f.hidden==='1'?r.hidden:!r.hidden);
  if(f.protection&&page==='worktrees')rows=rows.filter(r=>Boolean(r.protected)===(f.protection==='1'));
  const column=columns[page].find(c=>c[0]===p.sort);
  if(column)rows.sort((a,b)=>{const x=column[3](a),y=column[3](b);return (typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y),'sv'))*(p.desc?-1:1);});
  else if(page==='threads'||page==='projects')rows.sort((a,b)=>Number(b.pinned)-Number(a.pinned));
  if(page==='worktrees'&&p.grouped)rows.sort((a,b)=>(project(a.projectId)?.name||'').localeCompare(project(b.projectId)?.name||'','sv'));
  return rows;
}
function renderTable(page) {
  const p=pagePrefs(), rows=filteredRows(page,p), total=rows.length, size=50;
  p.page=Math.min(p.page||0,Math.max(0,Math.ceil(total/size)-1));
  const shown=rows.slice(p.page*size,(p.page+1)*size);
  const selected=columns[page].filter(c=>(p.columns||defaults[page]).includes(c[0]));
  const table=el('table'), head=el('thead'), hr=el('tr');
  for(const [key,label] of selected) {
    const th=el('th');th.scope='col';
    const b=btn(label+(p.sort===key?(p.desc?' ↓':' ↑'):''),()=>{p.desc=p.sort===key?!p.desc:false;p.sort=key;p.page=0;persist();renderData();},'');
    th.append(b);hr.append(th);
  }
  head.append(hr);table.append(head);
  const body=el('tbody'); let last=null;
  for(const r of shown) {
    if(page==='worktrees'&&p.grouped&&last!==r.projectId) {
      last=r.projectId;const g=el('tr',null,'group-heading'),cell=el('td',project(last)?.name||last);cell.colSpan=selected.length;g.append(cell);body.append(g);
    }
    const tr=el('tr',null,'selectable');tr.tabIndex=0;
    const open=()=>openDetail(page,r.id,r.instanceId);
    tr.onclick=open;tr.onkeydown=e=>{if(e.target===tr&&(e.key==='Enter'||e.key===' ')){e.preventDefault();open();}};
    tr.ondblclick=()=>{if(page==='threads')notice('Direktöppning är avstängd tills profilroutningen verifierats.');};
    for(const [, ,display] of selected) {const td=el('td');const v=display(r);if(v instanceof Node)td.append(v);else td.textContent=String(v??'—');tr.append(td);}
    body.append(tr);
  }
  table.append(body);
  const wrap=el('div',null,'table-wrap');wrap.append(table);
  const pager=el('div',null,'pager');
  const prev=btn('Föregående',()=>{p.page--;persist();renderData();});prev.disabled=p.page===0;
  const next=btn('Nästa',()=>{p.page++;persist();renderData();});next.disabled=(p.page+1)*size>=total;
  add(pager,prev,el('span',total?((p.page*size+1)+'–'+Math.min((p.page+1)*size,total)+' av '+total):'0 träffar','hint'),next);
  const root=el('div');add(root,total?wrap:empty('Inga objekt matchar filtret.'),pager);
  return root;
}
function stat(label,value,page,params={}) {
  const b=btn('',()=>goto(page,params),'stat');add(b,el('strong',value),el('span',label));return b;
}
function overviewView() {
  const o=state.ops, active=o.threads.filter(t=>t.activity.state==='running');
  const current=o.attention.filter(a=>!a.historical&&!a.acknowledged);
  const review=o.tasks.filter(t=>t.status==='review');
  const cards=el('div',null,'cards');
  add(cards,stat('Pågående körningar',active.length,'threads',{status:'running'}),
    stat('Uppmärksamhet',current.length,'overview',{attention:'1'}),
    stat('För granskning',review.length,'tasks',{status:'review'}),
    stat('Worktrees',o.worktrees.length,'worktrees'),stat('Projekt',o.projects.filter(p=>!p.hidden).length,'projects'),
    stat('Desktop-instanser',state.overview?.counts.runningInstances??0,'instances'));
  const root=el('div');add(root,el('p','Aktuell aktivitet och lokala granskningsbehov.' ,'hint'),cards);
  root.append(el('p','Svar, godkännanden och lässtatus saknar verifierad datakälla. De räknas därför inte som aktuella behov.','hint'));
  const list=el('div',null,'card');
  if(!active.length)list.append(empty('Inga verifierade pågående körningar.'));
  for(const t of active) {
    const row=el('div',null,'thread-row');
    add(row,add(el('div'),relation(t.title,'threads',t.id,t.instanceId),el('div',[t.project?.name||'Okänt projekt',t.instanceName,t.hookSignal?.description||t.activity.detail].join(' · '),'hint')),pill('running'));list.append(row);
  }
  root.append(section('Pågående arbete',list));
  const conflicts=(o.coordination||[]).filter(c=>c.state==='project-mismatch');
  if(conflicts.length) {
    const list=el('div',null,'card');
    for(const c of conflicts)list.append(relation(thread(c.threadId,c.instanceId)?.title||c.threadId,'threads',c.threadId,c.instanceId));
    root.append(section('Samordning behöver granskas',list));
  }
  const results=(o.results||[]).filter(r=>!r.acknowledged);
  const recent=el('div',null,'card');
  if(!results.length)recent.append(empty('Inga nya observerade resultat.'));
  for(const r of results) {
    const t=thread(r.threadId,r.instanceId);
    recent.append(add(el('div',null,'thread-row'),relation(t?.title||r.threadId,'threads',r.threadId,r.instanceId),
      pill(r.state),el('span',date(r.at),'hint'),btn('Kvittera lokalt',()=>action({type:'acknowledge-result',id:r.id}))));
  }
  root.append(section('Nya observerade resultat',recent));
  root.append(el('p','Lokal kvittering påverkar inte Desktops lässtatus.','hint'));
  const attention=el('div',null,'card');
  if(!current.length)attention.append(empty('Inga aktuella ohanterade poster.'));
  function attentionRow(a) {
    const row=el('div',null,'thread-row');
    const target=a.kind==='task'?'tasks':'threads';
    add(row,add(el('div'),relation(a.title,target,a.id,a.instanceId),el('div',status(a.type)+' · '+date(a.at),'hint')),
      btn(a.acknowledged?'Återställ':'Kvittera',()=>action({type:'acknowledge',id:a.fingerprint,enabled:!a.acknowledged})));
    return row;
  }
  for(const a of current)attention.append(attentionRow(a));
  const old=o.attention.filter(a=>a.historical||a.acknowledged);
  if(old.length) {const history=el('div');for(const a of old.slice(0,100))history.append(attentionRow(a));attention.append(details('Historik och kvitterade · '+old.length,history));}
  const attentionSection=section('Behöver uppmärksamhet',attention);attentionSection.id='attention-section';root.append(attentionSection);
  const summary=el('div',null,'card');
  add(summary,el('span',(state.accounts?.accounts||[]).length+' kontorader · '),link('Konton och kvoter',()=>goto('accounts')));
  root.append(section('Konton',summary));
  return root;
}
function quotaCell(value,reset) {
  const cell=el('div',null,'quota-cell'), bar=el('div',null,'quota'+(value<=10?' critical':value<=25?' low':''));
  if(value!=null) {const fill=el('span');fill.style.width=Math.max(0,Math.min(100,value))+'%';bar.append(fill);}
  add(cell,el('strong',value==null?'Okänd':value+'% kvar'),bar,el('div',remaining(reset),'hint'));return cell;
}
const reasons={'active-unverified':'Aktivt konto saknar verifierade kvoter','active-stale':'Aktivt kontos kvoter är gamla',
  'needs-activation':'Ett konto behöver aktiveras','no-verified-alternative':'Inget verifierat alternativ',
  'insufficient-verified-data':'Otillräckliga verifierade uppgifter','no-active-account':'Inget aktivt konto',
  'active-weekly-exhausted':'Veckokvoten är slut','active-five-hour-exhausted':'Femtimmarskvoten är slut',
  'ranked-best':'Ett annat konto rankas högre','active-is-best':'Aktivt konto rankas högst'};
const autoReasons={'auto-off':'AUTO är avstängt','observer-unverified':'Observatörens signal kan inte verifieras',
  'active-turns':'En körning pågår','no-candidates':'Inga kandidater','no-usable-target':'Inget användbart konto',
  'account-state-unverified':'Kontoläget kan inte verifieras','source-usage-unverified':'Källkontots kvot är osäker',
  'target-usage-unverified':'Målkontots kvot är osäker'};
function accountsView() {
  const view=state.accounts||{}, root=el('div');
  const grouped=new Map();
  for(const a of view.accounts||[]) {
    const key=a.accountGroupRef||a.instanceId+':'+a.label;
    if(!grouped.has(key))grouped.set(key,[]);
    grouped.get(key).push(a);
  }
  const table=el('table'), head=el('tr');
  for(const name of ['Konto','Instanser','5 timmar','Vecka','Sparade återställningar','Prioritet','Åtgärd'])head.append(el('th',name));
  table.append(add(el('thead'),head));
  const body=el('tbody');
  for(const rows of grouped.values()) {
    const a=rows.find(r=>r.active)||rows[0], row=el('tr');
    const differing=rows.some(r=>r.fiveHourRemaining!==a.fiveHourRemaining||r.weeklyRemaining!==a.weeklyRemaining||
      r.fiveHourResetAt!==a.fiveHourResetAt||r.weeklyResetAt!==a.weeklyResetAt);
    const instances=el('div');
    for(const r of rows)instances.append(el('div',r.instanceName+(r.active?' · aktivt':''),'hint'));
    const observations=el('div');
    for(const r of rows) observations.append(add(el('div'),line(r.instanceName,
      '5 h '+(r.fiveHourRemaining??'okänd')+'% · vecka '+(r.weeklyRemaining??'okänd')+'% · plats '+(r.rank??'okänd')),
      line('Kvoter',status(r.usageQuality))));
    if(rows.length>1)instances.append(details(differing?'Olika kvotobservationer':'Instansdetaljer',observations));
    const credits=a.resetCredits;
    add(row,add(el('td'),el('strong',a.label)),add(el('td'),instances),
      add(el('td'),quotaCell(a.fiveHourRemaining,a.fiveHourResetAt)),add(el('td'),quotaCell(a.weeklyRemaining,a.weeklyResetAt)),
      el('td',credits?credits.availableCount+' st'+(credits.earliestExpirationMs?' · '+date(credits.earliestExpirationMs):''):'Okänt'),
      el('td','#'+(a.rank??'–')+(a.fiveHourScore!=null?' · '+a.fiveHourScore.toFixed(1)+' p':'')),
      add(el('td'),btn('Förhandsvisa',()=>{
        const d=el('dialog',null,'form-dialog'), form=el('form'), instance=el('select'), operation=el('select');
        for(const [index,r] of rows.entries()){const o=el('option',r.instanceName);o.value=String(index);instance.append(o);}
        for(const [value,label] of [['switch','Kontoval'],['repair','Autentiseringsreparation'],['fiveHour','Femtimmarsaktivering'],['weekly','Veckoaktivering']]){
          const o=el('option',label);o.value=value;operation.append(o);
        }
        const output=el('p',null,'hint'), submit=el('button','Simulera','button primary');submit.type='submit';
        add(form,el('h2','Förhandsvisa kontoåtgärd'),instance,operation,submit,output,btn('Stäng',()=>d.close()));
        form.onsubmit=async e=>{e.preventDefault();try{
          const r=await action({type:'preview-account',id:rows[Number(instance.value)].accountRef,operation:operation.value});
          output.textContent=(r.eligible?'Grundvillkor uppfyllda':'Blockerad')+' · '+r.reason;
        }catch(e){output.textContent=e.message;}};
        d.append(form);document.body.append(d);d.addEventListener('close',()=>d.remove());d.showModal();
      })));
    body.append(row);
  }
  table.append(body);root.append(add(el('div',null,'table-wrap card'),table));
  const recommendations=el('div',null,'card section');
  recommendations.append(el('h2','Rekommendationer per instans'));
  for(const r of view.recommendations||[]) {
    const i=view.instances.find(x=>x.instanceId===r.instanceId);
    recommendations.append(line(i?.name||r.instanceId,(r.action==='stay'?'Behåll konto':r.action==='switch'?'Föreslaget konto':'Inget byte föreslås')+
      (r.accountLabel?' · '+r.accountLabel:'')+' · '+(reasons[r.reason]||r.reason)));
  }
  for(const i of view.instances||[])recommendations.append(line('AUTO · '+i.name,status(i.autoMode)));
  root.append(recommendations,el('div','Kontobyte och fortsättning är avstängda i DEV. Kvoter läses från befintlig cache.','hint'));
  return root;
}

const settingsTabs=['Allmänt','Utseende','Desktop-instanser','Konton och AUTO','Projekt och Git-regler','Övervakning','Notiser','Integrationer','Terminalfunktioner','Diagnostik'];
function mobilePairingDialog() {
  const dialog=el('dialog',null,'client-dialog');
  const heading=el('h2','Parkoppla mobil'), status=el('p',null,'hint'), devices=el('div'), code=el('div');
  const run=async body=>{
    try { return await request('/api/mobile-pairing',body); }
    catch(e) { status.textContent=e.message==='PAIRING_UNAVAILABLE'?'Mobilgatewayen är inte tillgänglig.':e.message; return null; }
  };
  async function refresh() {
    const list=await run({action:'list'}); if(!list)return;
    devices.replaceChildren(el('h3','Parkopplade enheter'));
    if(!list.length) devices.append(el('p','Inga parkopplade enheter.'));
    for(const device of list) {
      const row=el('div',null,'thread-row');
      row.append(el('strong',device.name),el('small','Senast sedd '+date(device.lastSeen)),
        btn('Återkalla',async()=>{
          if(!await confirmDialog('Återkalla åtkomsten för '+device.name+'?',{confirmLabel:'Återkalla'}))return;
          if(await run({action:'revoke',id:device.id}))await refresh();
        }));
      devices.append(row);
    }
  }
  const issue=btn('Skapa engångskod',async()=>{
    const result=await run({action:'issue'}); if(!result)return;
    const image=el('img');image.src=result.qr;image.alt='QR-kod för parkoppling';image.width=220;image.height=220;
    const address=el('a',result.origin);address.href=result.origin;
    code.replaceChildren(image,el('p',result.code),el('small','Gäller till '+date(result.expires)+' och kan användas en gång.'),address);
    status.textContent='Skanna med mobilens kamera eller skriv koden i parkopplingsvyn.';
  });
  dialog.append(heading,el('p','Anslut mobilen till Tailscale och öppna Tenki-adressen.'),issue,code,status,devices,
    btn('Stäng',()=>dialog.close()));
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);dialog.showModal();void refresh();
}
function settingsView() {
  const root=el('div'), tabs=el('div',null,'tabs');
  for(const name of settingsTabs) tabs.append(btn(name,()=>{state.settingsTab=name;renderData();},'button'+(state.settingsTab===name?' active':'')));
  root.append(tabs);
  const card=el('section',null,'card section');card.append(el('h2',state.settingsTab));root.append(card);
  const prefs=state.ops.preferences;
  const toggle=(label,checked,change)=>{
    const l=el('label',null,'check-row'), c=el('input');c.type='checkbox';c.checked=checked;c.onchange=()=>change(c.checked);
    return add(l,c,document.createTextNode(label));
  };
  if(state.settingsTab==='Allmänt') add(card,el('p','Tenki DEV använder ett separat datalager. Verkliga profiler och projekt är skrivskyddade.','hint'),
    line('Uppdatering','Automatisk var 30:e sekund'),line('Git-inventering','Varannan minut i bakgrunden'));
  if(state.settingsTab==='Allmänt' && !location.hostname.endsWith('.ts.net'))
    card.append(btn('Parkoppla mobil och hantera enheter',mobilePairingDialog));
  if(state.settingsTab==='Utseende') card.append(toggle('Högre kontrast',!!saved.contrast,value=>{saved.contrast=value;persist();document.body.classList.toggle('contrast',value);}));
  if(state.settingsTab==='Desktop-instanser') for(const i of state.overview.instances) add(card,line(i.name,status(i.state)),el('p',i.id,'hint'));
  if(state.settingsTab==='Konton och AUTO') {
    add(card,...(state.accounts?.instances||[]).map(i=>line('Verklig AUTO · '+i.name,status(i.autoMode))),
      line('Simuleringens standard',status(prefs.autoSimulation)),
      el('p','Simuleringen sparas endast i DEV. Den startar ingen schemaläggning eller fortsättning.','hint'),
      btn('Visa konton och kvoter',()=>goto('accounts')));
    const select=el('select');select.setAttribute('aria-label','Instans för AUTO-simulering');
    for(const i of state.overview.instances) {const o=el('option',i.name);o.value=i.id;select.append(o);}
    if(saved.autoInstance)select.value=saved.autoInstance;
    select.onchange=()=>{saved.autoInstance=select.value;persist();renderData();};
    const selected=select.value;
    add(card,select,toggle('Simulera AUTO HEADLESS för vald instans',(prefs.autoSimulations?.[selected]||prefs.autoSimulation)==='HEADLESS',
      v=>action({type:'preferences',instanceId:selected,autoSimulation:v?'HEADLESS':'OFF'})),btn('Förhandsvisa AUTO-beslut',async()=>{const r=await action({type:'preview-auto',instanceId:select.value});
      const actions={disabled:'Avstängd',blocked:'Blockerad',waiting:'Väntar',idle:'Ingen kandidat',resume:'Fortsättning föreslagen'};
      notice((actions[r.action]||r.action)+' · '+(autoReasons[r.reason]||r.reason||'Inga åtgärder utförda')+' · '+(r.candidateCount||0)+' kandidater');}));
  }
  if(state.settingsTab==='Projekt och Git-regler') add(card,el('p','Öppna ett projekt för att ange kanoniska grenar. Huvudarbetskopior och angivna skyddsgrenar kan inte reserveras i DEV.','hint'),
    btn('Visa projekt',()=>goto('projects')));
  if(state.settingsTab==='Övervakning') add(card,line('Inventering',state.ops.inventory.refreshing?'Pågår':'Väntar'),
    line('Senaste inventering',date(state.ops.inventory.updatedAt)),el('p','Befintliga rollout-observatörer återanvänds. Fönstret kan stängas medan DEV-tjänsten körs.','hint'));
  if(state.settingsTab==='Notiser') {
    card.append(toggle('Aktivera DEV-notiser',prefs.notifications,v=>action({type:'preferences',notifications:v})));
    for(const [key,label] of [['failed','Fel'],['interrupted','Avbrott'],['blocked','Blockerade uppgifter'],['review','Granskning']]) {
      card.append(toggle(label,prefs.notificationTypes.includes(key),v=>{
        const set=new Set(prefs.notificationTypes);if(v)set.add(key);else set.delete(key);
        return action({type:'preferences',notificationTypes:[...set]});
      }));
    }
    card.append(el('p','Endast nya, aktuella poster aviseras. Historiska poster kvitteras separat.','hint'));
  }
  if(state.settingsTab==='Integrationer') add(card,line('Quire','Frånkopplad'),line('Codex CLI','Lokalt uppgiftsregister'),line('Automatisk körning','Avstängd'));
  if(state.settingsTab==='Terminalfunktioner') {
    const table=el('table'), body=el('tbody');
    for(const c of state.ops.capabilities||[])body.append(add(el('tr'),el('td',c.feature),el('td',c.command),el('td',c.coverage)));
    table.append(body);card.append(add(el('div',null,'table-wrap'),table));
  }
  if(state.settingsTab==='Diagnostik') {
    add(card,line('Tjänst','http://127.0.0.1:8767'),line('Lässtatus','Okänd · Desktop-paritet ej verifierad'),
      line('Direktöppning','Avstängd · profilroutning ej verifierad'),line('Arbetskopior','Ingen radering tillåten'),
      line('Inventeringsfel',state.ops.inventory.errors.length),line('Aktivitetskälla','Rollout-observatör och filtid'),
      el('p','En gammal signal visas som osäker efter 30 minuter. Filens ändringstid bevisar inte att en körning pågår.','hint'));
    for(const unit of state.ops.services||[])card.append(line(unit.id,unit.state+(unit.subState?' · '+unit.subState:'')));
    for(const i of state.overview.observer||[]) add(card,line(i.instanceId,i.observer?.healthy?'Färsk signal':'Okänd eller gammal signal'));
    if(state.ops.inventory.errors.length)card.append(details('Inventeringsfel',el('pre',JSON.stringify(state.ops.inventory.errors,null,2))));
  }
  return root;
}
function instancesView() {
  const root=el('div',null,'cards');
  for(const i of state.overview.instances) root.append(add(el('section',null,'card'),el('h2',i.name),pill(i.state),
    el('p','Verifierade processägare · '+i.verifiedRootCount,'hint'),btn('Visa trådar',()=>goto('threads',{instance:i.id})),
    details('Tekniska detaljer',line('Instans-ID',i.id))));
  return root;
}
function renderData() {
  if(!state.ops||!$('content'))return;
  const content=$('content'), page=state.page;
  let result;
  if(columns[page]) {
    const p=pagePrefs();
    result=renderTable(page);
    const summary=$('table-summary');
    if(summary) {
      const o=state.ops;
      if(page==='worktrees') summary.textContent=o.worktrees.length+' worktrees · '+o.worktrees.filter(w=>w.status==='dirty').length+
        ' ändrade · '+o.worktrees.filter(w=>w.protected).length+' skyddade · '+(o.inventory.refreshing?'Inventerar…':'Inventerad '+date(o.inventory.updatedAt));
      else if(page==='threads')summary.textContent=o.threads.length+' trådar · '+o.threads.filter(t=>t.activity.state==='uncertain').length+' osäkra';
      else summary.textContent=(page==='projects'?o.projects.length+' projekt':o.tasks.length+' utvecklingsuppgifter');
    }
  } else if(page==='overview')result=overviewView();
  else if(page==='accounts')result=accountsView();
  else if(page==='instances')result=instancesView();
  else if(page==='settings')result=settingsView();
  else if(page==='queue') {
    result=el('div',null,'card');
    const queue=state.ops.tasks.filter(t=>['ready','queued'].includes(t.status)&&
      (t.dependsOn||[]).every(id=>task(id)?.status==='done')&&!state.ops.reservations.some(r=>r.taskId===t.id&&['active','needs-review'].includes(r.status)));
    if(!queue.length)result.append(empty('Inga uppgifter är redo för kön.'));
    for(const t of queue)result.append(add(el('div',null,'thread-row'),relation(t.title,'tasks',t.id),pill(t.status)));
  }
  if(result)content.replaceChildren(result);
}
let loading=false;
async function load(initial=false) {
  if(loading)return;loading=true;
  const y=window.scrollY;
  try {
    const [ops,overview,accounts]=await Promise.all([request('/api/operations'),request('/api/overview'),request('/api/accounts')]);
    state.ops=ops;state.overview=overview;state.accounts=accounts;
    $('updated-at').textContent='Uppdaterad '+date(ops.generatedAt);
    if(initial)route();
    else {
      renderData();
      if(window.scrollY!==y)window.scrollTo(0,y);
    }
  } catch(e) {notice('Data kunde inte uppdateras: '+e.message,true);}
  finally {loading=false;}
}
async function start() {
  document.body.classList.add('ops');document.body.classList.toggle('contrast',!!saved.contrast);
  $('page').removeAttribute('aria-live');
  state.token=(await request('/api/bootstrap')).token;
  await load(true);
  window.addEventListener('hashchange',route);
  if(location.hostname.endsWith('.ts.net')) {
    const form=el('form'); form.method='post'; form.action='/logout';
    const b=el('button','Logga ut från mobil'); b.type='submit'; form.append(b); $('main-sidebar').append(form);
  }
  $('mobile-menu').onclick=()=>setMobileMenu(!document.body.classList.contains('mobile-menu-open'));
  $('mobile-shade').onclick=()=>setMobileMenu(false);
  document.addEventListener('codex-navigation-selected',()=>setMobileMenu(false));
  document.addEventListener('keydown',e=>{if(e.key==='Escape')setMobileMenu(false);});
  let scrollTimer;
  window.addEventListener('scroll',()=>{
    const page=state.page, y=window.scrollY;
    clearTimeout(scrollTimer);
    scrollTimer=setTimeout(()=>{pagePrefs(page).scroll=y;persist();},250);
  },{passive:true});
  const events=new EventSource('/api/events');let first=true;
  events.addEventListener('snapshot',()=>{if(first){first=false;return;}void load();});
  events.onerror=()=>{$('service-label').textContent='Återansluter…';$('service-dot').classList.remove('online');};
  events.onopen=()=>{$('service-label').textContent='DEV · skrivskyddade källor';$('service-dot').classList.add('online');};
}
void start().catch(e=>notice(e.message,true));
