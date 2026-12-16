const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};
function button(label, fn) {
  const n = el('button', label, 'button small');
  n.type = 'button'; n.onclick = fn; return n;
}
function select(label) {
  const n = el('select'); n.setAttribute('aria-label', label); return n;
}
function option(n, value, label) {
  const o = el('option', label); o.value = value; n.append(o);
}
function safeLink(url) {
  try { const u = new URL(url); return ['https:', 'http:'].includes(u.protocol) ? u.href : null; } catch { return null; }
}
function inline(parent, text) {
  const pattern = /(`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*\n]+\*\*)/g;
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    parent.append(document.createTextNode(text.slice(last, m.index)));
    const s = m[0];
    if (s.startsWith('`')) parent.append(el('code', s.slice(1, -1)));
    else if (s.startsWith('**')) parent.append(el('strong', s.slice(2, -2)));
    else {
      const match = s.match(/^\[([^\]]+)\]\((.+)\)$/);
      const href = safeLink(match[2]);
      if (href) { const a = el('a', match[1]); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; parent.append(a); }
      else parent.append(document.createTextNode(s));
    }
    last = m.index + s.length;
  }
  parent.append(document.createTextNode(text.slice(last)));
}
function highlight(node, text) {
  const tokens = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:const|let|var|function|return|if|else|for|while|class|new|import|from|export|async|await|def|from|in|try|catch|throw|true|false|null|None|True|False)\b|\b\d+(?:\.\d+)?\b)/g;
  let last = 0;
  for (const m of text.matchAll(tokens)) {
    node.append(document.createTextNode(text.slice(last, m.index)));
    const token = m[0], span = el('span', token, /^['"]/.test(token) ? 'syntax-string' : /^\d/.test(token) ? 'syntax-number' : 'syntax-keyword');
    node.append(span); last = m.index + token.length;
  }
  node.append(document.createTextNode(text.slice(last)));
}
function markdown(text) {
  const root = el('div', null, 'client-markdown');
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) {
      const code = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      const pre = el('pre'), c = el('code'); highlight(c, code.join('\n')); pre.append(c);
      const box = el('div', null, 'client-code');
      box.append(button('Kopiera', () => navigator.clipboard.writeText(c.textContent)), pre); root.append(box);
    } else if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i+1])) {
      const table = el('table'); const cells = s => s.trim().replace(/^\||\|$/g, '').split('|');
      const row = (s, tag) => { const tr = el('tr'); for (const v of cells(s)) { const td = el(tag); inline(td, v.trim()); tr.append(td); } table.append(tr); };
      row(line, 'th'); i++;
      while (i + 1 < lines.length && lines[i+1].includes('|')) row(lines[++i], 'td');
      root.append(table);
    } else if (line.trim()) {
      const heading = line.match(/^(#{1,6})\s+(.*)/), list = line.match(/^\s*[-*]\s+(.*)/);
      const p = el(heading ? 'h' + Math.min(heading[1].length + 2, 6) : 'p');
      inline(p, heading ? heading[2] : list ? '• ' + list[1] : line); root.append(p);
    }
  }
  return root;
}

export function mountClient(host, { request, data, notice }) {
  const rpc = (action, fields = {}) => request('/api/client', { action, ...fields });
  let overview = null, selected = null, epoch = null, sequence = 0, items = new Map(), active = false;
  let models = [], images = [], pollBusy = false, selectionVersion = 0, pending = [], threadFloor = 0, opening = false;
  const accountInfo = new Map(), loginInfo = new Map(), groupOpen = new Map();
  let accountsOpen = false, threadSearch = '';
  let pinned = [];
  try { pinned = JSON.parse(localStorage.getItem('codex-client-pins') || '[]'); } catch {}
  const shell = el('div', null, 'client-layout'), side = el('aside', null, 'client-side');
  const main = el('div', null, 'client-main'), toolbar = el('div', null, 'client-toolbar');
  const history = el('div', null, 'client-history'), waits = el('div', null, 'client-waits');
  const composer = el('form', null, 'client-composer'), input = el('textarea');
  input.placeholder = 'Skriv ett meddelande…'; input.rows = 4;
  const controls = el('div', null, 'client-controls'), imageInput = el('input');
  imageInput.type = 'file'; imageInput.accept = 'image/png,image/jpeg,image/webp,image/gif'; imageInput.multiple = true;
  const model = select('Modell'), effort = select('Resonemangsnivå');
  const send = el('button', 'Skicka', 'button'); send.type = 'submit';
  const interrupt = button('Avbryt', () => call(async () => { await rpc('interrupt', selected); }));
  const steer = button('Ge instruktion', () => submit(true));
  controls.append(model, effort, imageInput, send, steer, interrupt);
  composer.append(input, controls); main.append(toolbar, history, waits, composer); shell.append(side, main); host.append(shell);
  function call(fn) { return Promise.resolve().then(fn).catch(e => notice(e.message, true)); }
  function selectedFields() { return selected ? { accountId: selected.accountId, threadId: selected.threadId } : {}; }
  const statusLabels = { ready:'Redo', running:'Arbetar', tool:'Verktygsarbete', 'waiting-approval':'Väntar på godkännande',
    'waiting-input':'Väntar på svar', completed:'Avslutad', interrupted:'Avbruten', failed:'Fel', unknown:'Okänd kontakt' };
  function setEfforts() {
    effort.replaceChildren(); option(effort, '', 'Standardnivå');
    const m = models.find(x => x.model === model.value) || models.find(x => x.isDefault);
    for (const e of m?.supportedReasoningEfforts || []) option(effort, e.reasoningEffort, e.reasoningEffort);
  }
  model.onchange = setEfforts;
  async function loadModels(accountId) {
    models = []; model.replaceChildren(); option(model, '', 'Standardmodell'); setEfforts();
    if (!accountId) return;
    try {
      const r = await rpc('models', { accountId }); models = r.data || [];
      for (const m of models) if (!m.hidden) option(model, m.model, m.displayName || m.model);
      setEfforts();
    } catch (e) { notice(e.message, true); }
  }
  function accountChoice() {
    return overview?.preferredAccount || (overview?.accounts.length === 1 ? overview.accounts[0].id : '');
  }
  async function refresh() {
    overview = await rpc('overview'); renderSide(); renderWaits(overview.pending || []);
  }
  function renderSide() {
    side.replaceChildren();
    side.append(el('h2', 'Codex'), button('Ny tråd', () => newThread()));
    const search = el('input'); search.placeholder = 'Sök trådar'; search.value = threadSearch;
    const list = el('div'); side.append(search, list);
    function fill() {
      list.replaceChildren();
      const groups = new Map();
      for (const t of overview?.threads || []) {
        if (t.archived || !(t.title || t.threadId).toLowerCase().includes(search.value.toLowerCase())) continue;
        const key = pinned.includes(t.threadId) ? 'Fästa' : (data()?.projects.find(p => p.id === t.projectId)?.name || t.projectId);
        if (!groups.has(key)) groups.set(key, []); groups.get(key).push(t);
      }
      for (const [name, threads] of groups) {
        const group = el('details'); group.open = groupOpen.get(name) ?? true;
        group.ontoggle = () => groupOpen.set(name, group.open); group.append(el('summary', name));
        for (const t of threads) {
          const running = overview.turns?.[t.threadId];
          const b = button((running ? '● ' : t.completedAt > (t.readAt || 0) ? '• ' : '') + (t.title || t.threadId.slice(0, 12)), () => call(() => openThread(t)));
          b.title = statusLabels[overview.status?.[t.threadId]] || 'Redo';
          if (['waiting-approval','waiting-input','unknown','failed'].includes(overview.status?.[t.threadId]))
            b.append(el('small', ' · ' + b.title));
          b.className = 'client-thread' + (selected?.threadId === t.threadId ? ' selected' : '');
          group.append(b);
        }
        list.append(group);
      }
    }
    search.oninput = () => { threadSearch = search.value; fill(); }; fill();
    const accounts = el('details'); accounts.open = accountsOpen;
    accounts.ontoggle = () => {
      accountsOpen = accounts.open;
      if (!accounts.open) return;
      const missing = (overview?.accounts || []).filter(a => !accountInfo.has(a.id));
      if (missing.length) {
        for (const a of missing) accountInfo.set(a.id, null);
        void call(async () => {
          await Promise.all(missing.map(a => checkAccount(a.id).catch(() => accountInfo.set(a.id, null))));
          renderSide();
        });
      }
    };
    accounts.append(el('summary', 'Konton'));
    async function checkAccount(accountId) {
      const r = await rpc('account', { accountId });
      accountInfo.set(accountId, r); return r;
    }
    for (const a of overview?.accounts || []) {
      const info = accountInfo.get(a.id);
      const row = el('div', null, 'client-account');
      row.append(el('strong', a.name + (overview.preferredAccount === a.id ? ' · standard' : '')),
        el('p', info ? (info.account?.email || info.account?.type || 'Utloggad') : 'Status ej kontrollerad'));
      row.append(button('Status', () => call(async () => { await checkAccount(a.id); renderSide(); })));
      if (info?.account) {
        if (info.limits?.rateLimits) row.append(el('pre', JSON.stringify(info.limits.rateLimits, null, 2)));
        row.append(button('Logga ut', () => call(async () => {
          if (!confirm('Logga ut detta testkonto?')) return;
          await rpc('logout', { accountId: a.id }); loginInfo.delete(a.id);
          await checkAccount(a.id); await refresh();
        })), button('Standardkonto', () => call(async () => {
          await rpc('preference', { accountId: a.id }); await refresh(); notice('Standardkonto valt');
        })));
      } else {
        row.append(button('Logga in', () => call(async () => {
          const r = await rpc('login', { accountId: a.id });
          loginInfo.set(a.id, r.userCode); renderSide();
        })));
      }
      if (loginInfo.has(a.id)) {
        const p = el('p', 'Kod: ' + loginInfo.get(a.id) + ' ');
        p.append(button('Öppna i standardwebbläsaren', () => call(async () => {
          await rpc('open-login', { accountId: a.id });
          notice('Inloggningen skickades till standardwebbläsaren');
        }))); row.append(p);
      }
      accounts.append(row);
    }
    const name = el('input'); name.placeholder = 'Namn på testkonto';
    accounts.append(name, button('Registrera', () => call(async () => {
      const a = await rpc('register', { name: name.value });
      await checkAccount(a.id); await refresh(); notice('Testkonto registrerat');
    })));
    accounts.append(button('Automatiskt val', () => call(async () => {
      await rpc('preference'); await refresh(); notice('Automatiskt kontoval aktiverat');
    })));
    side.append(accounts);
  }
  function newThread() {
    controls.prepend(model, effort);
    toolbar.replaceChildren(); history.replaceChildren(); waits.replaceChildren();
    ++selectionVersion; opening = false; selected = null; active = false; items.clear(); composer.hidden = true;
    const project = select('Projekt'), tree = select('Worktree');
    option(project, '', 'Välj projekt');
    for (const p of data()?.projects || []) option(project, p.id, p.name);
    const account = select('Konto'); option(account, '', 'Automatiskt konto');
    for (const a of overview?.accounts || []) option(account, a.id, a.name);
    account.value = overview?.preferredAccount || '';
    const task = select('Utvecklingsuppgift');
    const title = el('input'); title.placeholder = 'Titel för ny utvecklingsuppgift';
    const write = el('input'); write.type = 'checkbox';
    const label = el('label', ' Skrivande arbete '); label.prepend(write);
    let extra = [];
    function trees() {
      tree.replaceChildren(); option(tree, '', 'Projektets arbetskatalog');
      task.replaceChildren(); option(task, '', 'Ny utvecklingsuppgift');
      for (const t of (data()?.tasks || []).filter(t => t.projectId === project.value)) option(task, t.id, t.title);
      for (const t of [...(data()?.worktrees || []), ...extra].filter(t => t.projectId === project.value))
        option(tree, t.id, t.branch || t.path);
    }
    project.onchange = trees; trees();
    account.onchange = () => call(() => loadModels(account.value || accountChoice()));
    const createTree = button('Skapa worktree', () => call(async () => {
      if (!project.value) throw Error('Välj projekt först');
      if (!confirm('Skapa en ny Git-worktree för projektet?')) return;
      const t = await rpc('worktree', { projectId: project.value });
      extra.push(t); trees(); tree.value = t.id; write.checked = true;
    }));
    const choices = el('div', null, 'client-controls');
    choices.append(model, effort);
    toolbar.append(el('h2', 'Ny tråd'), project, tree, account, choices, label, task, title, createTree,
      button('Starta tråd', () => call(async () => {
        if (!project.value) throw Error('Välj projekt först');
        if (write.checked && !tree.value) throw Error('Välj en registrerad worktree eller skapa en ny');
        let treeId = tree.value || null;
        const chosen = (data()?.worktrees || []).find(t => t.id === treeId) || extra.find(t => t.id === treeId);
        if (chosen && !chosen.registered) {
          const registered = await rpc('register-tree', { projectId: project.value, path: chosen.path });
          treeId = registered.id;
        }
        const r = await rpc('start', { projectId: project.value, worktreeId: treeId,
          writable: write.checked, taskId: task.value || null, title: title.value || 'Codex-arbete',
          accountId: account.value || null, model: model.value || null,
          requestId: crypto.randomUUID() });
        await refresh(); await openThread({ threadId: r.thread.id, accountId: r.accountId });
      })));
    void call(() => loadModels(accountChoice()));
  }
  function putItem(item) {
    if (!item?.id) return;
    const old = items.get(item.id);
    items.set(item.id, { ...old, ...item });
  }
  async function openThread(t) {
    controls.prepend(model, effort);
    const version = ++selectionVersion;
    selected = t; items = new Map(); composer.hidden = false; opening = true;
    const r = await rpc('read', { accountId: t.accountId, threadId: t.threadId });
    if (version !== selectionVersion) return;
    for (const turn of r.thread?.turns || []) for (const item of turn.items || []) putItem(item);
    const snapshot = await rpc('overview');
    if (version !== selectionVersion) return;
    for (const item of snapshot.live?.[t.threadId] || []) putItem(item);
    threadFloor = snapshot.sequence; opening = false;
    await rpc('mark-read', { accountId: t.accountId, threadId: t.threadId });
    active = Boolean(overview?.turns?.[t.threadId]);
    toolbar.replaceChildren(el('strong', r.thread?.name || t.title || 'Konversation'),
      button('Fäst / lossa', () => {
        pinned = pinned.includes(t.threadId) ? pinned.filter(x => x !== t.threadId) : [...pinned, t.threadId];
        localStorage.setItem('codex-client-pins', JSON.stringify(pinned)); renderSide();
      }),
      button('Återanslut', () => call(async () => {
        await rpc('resume', selectedFields()); await openThread(t);
      })),
      button('Förgrena', () => call(async () => {
        const f = await rpc('fork', selectedFields()); await refresh();
        await openThread({ threadId: f.thread.id, accountId: t.accountId });
      })),
      button('Byt namn', () => call(async () => {
        const name = prompt('Trådtitel', r.thread?.name || '');
        if (name) { await rpc('rename', { ...selectedFields(), name }); await refresh(); toolbar.firstChild.textContent = name; }
      })),
      button('Arkivera', () => call(async () => {
        if (!confirm('Arkivera tråden?')) return;
        await rpc('archive', selectedFields()); selected = null; composer.hidden = true;
        toolbar.replaceChildren(); history.replaceChildren(); await refresh();
      })));
    renderHistory(); renderSide(); await loadModels(t.accountId);
  }
  function renderHistory() {
    const atBottom = history.scrollHeight - history.scrollTop - history.clientHeight < 80;
    history.replaceChildren();
    for (const item of items.values()) {
      const box = el('article', null, 'client-item');
      if (item.type === 'userMessage') {
        box.append(el('strong', 'Du'));
        for (const part of item.content || []) if (part.type === 'text') box.append(markdown(part.text));
      } else if (item.type === 'agentMessage') box.append(el('strong', 'Codex'), button('Kopiera text', () => navigator.clipboard.writeText(item.text || '')), markdown(item.text));
      else {
        const d = el('details'); d.append(el('summary', item.type === 'commandExecution' ? 'Kommando · ' + (item.command || '') :
          item.type === 'fileChange' ? 'Filändringar' : item.type || 'Aktivitet'));
        const details = item.aggregatedOutput || item.text || JSON.stringify(item.changes || item, null, 2);
        d.append(el('pre', details)); box.append(d);
      }
      history.append(box);
    }
    if (atBottom) history.scrollTop = history.scrollHeight;
  }
  function renderWaits(requests) {
    pending = requests; waits.replaceChildren();
    for (const p of requests.filter(p => p.threadId === selected?.threadId)) {
      const box = el('div', null, 'client-request'); box.append(el('strong', 'Codex väntar på dig'));
      if (p.method === 'item/tool/requestUserInput') {
        const fields = {};
        for (const q of p.questions || []) {
          const field = el('input'); fields[q.id] = field;
          const label = el('label', q.question); label.append(field); box.append(label);
        }
        box.append(button('Svara', () => call(async () => {
          await rpc('respond', { key: p.key, answers: Object.fromEntries(Object.entries(fields).map(([k,v]) => [k,v.value])) });
          await refresh();
        })));
      } else {
        box.append(el('pre', p.command || p.reason || JSON.stringify(p.changes || {}, null, 2)));
        for (const [label, decision] of [['Godkänn', 'accept'], ['Neka', 'decline']])
          box.append(button(label, () => call(async () => { await rpc('respond', { key: p.key, decision }); await refresh(); })));
      }
      waits.append(box);
    }
  }
  async function submit(steering = false) {
    if (!selected) return;
    const value = input.value, fields = selectedFields();
    if (!value.trim() && !images.length) return;
    send.disabled = steer.disabled = true;
    try {
      await rpc(steering ? 'steer' : 'send', { ...fields, text: value, images,
        model: model.value || null, effort: effort.value || null, requestId: crypto.randomUUID() });
      input.value = ''; images = []; imageInput.value = '';
    } catch (e) { notice(e.message + ' · Kontrollera trådens status före nytt försök.', true); }
    finally { send.disabled = steer.disabled = false; }
  }
  composer.onsubmit = e => { e.preventDefault(); void submit(); };
  imageInput.onchange = () => call(async () => {
    images = [];
    for (const f of [...imageInput.files].slice(0, 4)) {
      if (!['image/png','image/jpeg','image/webp','image/gif'].includes(f.type) || f.size > 1400000) throw Error('Bilden är för stor eller har fel format');
      images.push(await new Promise((resolve, reject) => {
        const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(f);
      }));
    }
  });
  async function poll() {
    if (!host.isConnected || pollBusy) return;
    pollBusy = true;
    try {
      const r = await rpc('events', { epoch, after: sequence });
      epoch = r.epoch; sequence = r.sequence;
      if (r.reset) { await refresh(); return; }
      let changed = false, refreshNeeded = false;
      for (const e of r.events) {
        const p = e.params || {};
        if (e.method === 'account/login/completed') {
          loginInfo.delete(e.accountId);
          void call(async () => {
            accountInfo.set(e.accountId, await rpc('account', { accountId: e.accountId }));
            renderSide(); await loadModels(accountChoice());
          });
        }
        if (e.method === 'client/request' || e.method === 'serverRequest/resolved' ||
            e.method === 'turn/started' || e.method === 'turn/completed' || e.method.startsWith('account/')) refreshNeeded = true;
        if (opening || e.sequence <= threadFloor || !selected || p.threadId !== selected.threadId || e.accountId !== selected.accountId) continue;
        if ((e.method === 'item/started' || e.method === 'item/completed') && p.item) { putItem(p.item); changed = true; }
        if (e.method === 'item/agentMessage/delta') {
          const old = items.get(p.itemId) || { id: p.itemId, type: 'agentMessage', text: '' };
          putItem({ ...old, text: (old.text || '') + p.delta }); changed = true;
        }
        if (e.method === 'client/disconnected') notice('App Server tappade kontakten. Kontrollera status före nytt försök.', true);
      }
      if (changed) renderHistory();
      if (refreshNeeded) await refresh();
    } catch { /* Retry on the next poll. */ }
    finally { pollBusy = false; }
  }
  void call(async () => {
    await refresh(); epoch = overview.epoch; sequence = overview.sequence;
    newThread();
  });
  const timer = setInterval(() => { if (!host.isConnected) clearInterval(timer); else void poll(); }, 1000);
}
