// Keeps each scope independent. Writes use server revisions, including after reconnects.
const copy = v => ({text:String(v?.text || ''), images:[...(v?.images || [])], files:(v?.files || []).map(f => ({name:f.name,text:f.text}))});
const same = (a,b) => JSON.stringify(copy(a)) === JSON.stringify(copy(b));
const empty = v => !v.text && !v.images.length && !v.files.length;
const keyOf = scope => JSON.stringify([scope.accountId || '', scope.threadId || '', scope.projectId || '']);
export class ComposerSync {
  constructor(rpc, {delay=500, status=()=>{}}={}) {
    this.rpc=rpc; this.delay=delay; this.status=status; this.scopes=new Map(); this.current=null;
  }
  report(s, state, error) {
    s.state=state; s.error=error;
    if (this.current===s) this.status({state,error,remote:s.remote,local:copy(s.value)});
  }
  bind(scope, local, apply) {
    const key=keyOf(scope);
    let s=this.scopes.get(key);
    if (!s) {
      s={scope:{...scope},value:copy(local),remote:null,revision:null,ready:false,dirty:false};
      this.scopes.set(key,s);
    }
    this.current=s; s.apply=apply;
    if (!s.ready && !s.loading) {
      s.loading=this.load(s).finally(()=>{s.loading=null;});
    } else {
      this.report(s,s.state || 'saved',s.error);
      if (s.ready) void this.refresh();
    }
    return key;
  }
  async load(s) {
    this.report(s,'loading');
    try {
      const result=await this.rpc('composer/read',{scope:s.scope});
      s.remote=copy(result); s.revision=result.revision ?? null; s.ready=true;
      if (same(s.value,s.remote)) {s.dirty=false; this.report(s,'saved');}
      else if (empty(s.value) && !s.dirty) {
        s.value=copy(s.remote); if (this.current===s) s.apply(copy(s.value));
        this.report(s,'saved');
      } else if (empty(s.remote)) {s.dirty=true; this.schedule(s);}
      else {s.dirty=true; this.report(s,'conflict');}
    } catch (e) { this.report(s,'offline',e); }
  }
  update(value) {
    const s=this.current; if (!s || same(s.value,value)) return;
    s.value=copy(value); s.dirty=!s.remote || !same(s.value,s.remote);
    if (s.state==='conflict') {this.report(s,'conflict'); return;}
    if (!s.ready || s.checking) {this.report(s,s.state || 'loading'); return;}
    if (!s.dirty) {clearTimeout(s.timer); this.report(s,'saved'); return;}
    this.schedule(s);
  }
  unbind() { this.current=null; }
  async refresh() {
    const s=this.current;
    if (!s || !s.ready || s.state==='conflict') return;
    if (s.writing || s.checking) {s.refreshPending=true; return;}
    clearTimeout(s.timer); s.checking=true;
    const previous=copy(s.remote);
    try {
      const result=await this.rpc('composer/read',{scope:s.scope});
      const remote=copy(result);
      s.remote=remote; s.revision=result.revision ?? null;
      if (same(s.value,remote)) {s.dirty=false; this.report(s,'saved');}
      else if (same(previous,remote)) {s.dirty=true; this.report(s,'saving');}
      else if (!s.dirty) {
        s.value=copy(remote);
        if (this.current===s) s.apply(copy(remote));
        this.report(s,'saved');
      } else {s.dirty=true; this.report(s,'conflict');}
    } catch(e) {this.report(s,'offline',e);}
    finally {
      s.checking=false;
      if (s.dirty && s.state==='saving') this.schedule(s);
      if (s.refreshPending && this.current===s) {s.refreshPending=false; void this.refresh();}
    }
  }
  clear(scope, expected) {
    const s=this.scopes.get(keyOf(scope));
    if (!s || !same(s.value,expected)) return;
    const value=copy(null);
    if (this.current===s) s.apply(value);
    const current=this.current; this.current=s; this.update(value); this.current=current;
  }
  schedule(s) {
    clearTimeout(s.timer); this.report(s,'saving');
    s.timer=setTimeout(()=>{void this.write(s);},this.delay);
  }
  async write(s) {
    if (s.writing || !s.ready || !s.dirty || s.state==='conflict') return;
    s.writing=true;
    const value=copy(s.value), previous=copy(s.remote);
    try {
      const result=await this.rpc('composer/write',{scope:s.scope,revision:s.revision,...value});
      s.remote=copy(result); s.revision=result.revision; s.dirty=!same(s.value,s.remote);
      this.report(s,s.dirty?'saving':'saved');
    } catch (e) {
      // Read the latest version before offering a choice. Preserve the local version.
      try {
        const result=await this.rpc('composer/read',{scope:s.scope});
        s.remote=copy(result); s.revision=result.revision ?? null;
        if (same(s.value,s.remote)) {s.dirty=false; this.report(s,'saved');}
        else if (same(previous,s.remote)) {s.dirty=true; this.report(s,'offline',e);}
        else {s.dirty=true; this.report(s,'conflict',e);}
      } catch {this.report(s,'offline',e);}
    } finally {
      s.writing=false;
      if (s.dirty && s.state==='saving') this.schedule(s);
      if (s.refreshPending && this.current===s) {s.refreshPending=false; void this.refresh();}
    }
  }
  resolve(useServer) {
    const s=this.current; if (!s || s.state!=='conflict') return;
    if (useServer) {
      s.value=copy(s.remote); s.dirty=false; s.apply(copy(s.value)); this.report(s,'saved');
    } else {s.dirty=true; this.schedule(s);}
  }
  retry() {
    const s=this.current; if (!s) return;
    if (!s.ready) {if (!s.loading) s.loading=this.load(s).finally(()=>{s.loading=null;});}
    else if (s.state==='offline') {
      // Re-read to detect changes made while disconnected.
      const previous=copy(s.remote);
      s.loading=(async()=>{
        this.report(s,'loading');
        try {
          const result=await this.rpc('composer/read',{scope:s.scope});
          s.remote=copy(result); s.revision=result.revision ?? null;
          if (same(s.value,s.remote)) {s.dirty=false; this.report(s,'saved');}
          else if (same(previous,s.remote)) {s.dirty=true; this.schedule(s);}
          else {s.dirty=true; this.report(s,'conflict');}
        } catch(e) {this.report(s,'offline',e);}
      })().finally(()=>{s.loading=null;});
    }
  }
  dispose() {
    this.current=null;
    for (const s of this.scopes.values()) {
      clearTimeout(s.timer);
      if (s.ready && s.dirty && s.state!=='conflict' && !s.checking) void this.write(s);
    }
  }
}
