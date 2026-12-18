import { performance } from 'node:perf_hooks';
import { buildGroups } from '../web/codex-center/project-navigation.mjs';
const projects = Array.from({length:300}, (_,i) => ({id:'p'+i,name:'Projekt '+i}));
const threads = Array.from({length:12000}, (_,i) => ({accountId:'a'+i%4,threadId:'t'+i,projectId:'p'+i%300,title:'Tråd '+i,updatedAt:i}));
const pending = Array.from({length:600}, (_,i) => ({threadId:'t'+i*17,method:'item/tool/requestUserInput'}));
const overview = {pending,status:{},turns:{}};
const times = [];
for (let i=0; i<10; i++) {
  const start = performance.now();
  const groups = buildGroups({projects, threads, overview});
  if (groups.reduce((sum,g) => sum + g.threads.length,0) !== threads.length) throw Error('Lost threads');
  times.push(performance.now()-start);
}
const sorted = [...times].sort((a,b) => a-b);
console.log(JSON.stringify({projects:projects.length,threads:threads.length,pending:pending.length,
  milliseconds:times.map(x=>+x.toFixed(1)),medianMs:+((sorted[4]+sorted[5])/2).toFixed(1)}));
