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
  let sideParts = null, accountDialog = null, threadSearch = '';
  const scrollPositions = new Map(), drafts = new Map();
  const draftKey = t => t ? t.accountId + ':' + t.threadId : '';
  function saveDraft() {
    if (!selected) return;
    const key = draftKey(selected), value = { text: input.value, images: [...images] };
    drafts.set(key, value); scrollPositions.set(key, history.scrollTop);
    try { sessionStorage.setItem('codex-draft:' + key, JSON.stringify(value)); } catch {}
  }
  function restoreDraft(t) {
    const key = draftKey(t); let value = drafts.get(key);
    try { value ||= JSON.parse(sessionStorage.getItem('codex-draft:' + key) || 'null'); } catch {}
    input.value = value?.text || ''; images = value?.images || []; imageInput.value = ''; renderImages();
  }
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
  const previews = el('div', null, 'client-previews');
  function renderImages() {
    previews.replaceChildren();
    images.forEach((url, index) => {
      const row = el('span'); const img = el('img'); img.src = url; img.alt = 'Bilaga ' + (index + 1); img.width = 64;
      row.append(img, button('Ta bort', () => { images.splice(index, 1); renderImages(); saveDraft(); })); previews.append(row);
    });
  }
  input.oninput = saveDraft;
  composer.append(input, previews, controls); main.append(toolbar, history, waits, composer); shell.append(side, main); host.append(shell);
  const messages = {
    ACCOUNT_SELECTION_REQUIRED:'Välj konto under Fler inställningar eller kontrollera att ett konto är inloggat.',
    CHATGPT_LOGIN_REQUIRED:'Logga in på kontot innan du startar en konversation.',
    ACCOUNT_USAGE_LIMITED:'Kontot har nått sin användningsgräns.',
    ACCOUNT_BUSY:'Vänta tills kontots pågående arbete är klart innan du loggar ut.',
    LOGIN_EXPIRED:'Inloggningen har gått ut. Starta en ny inloggning.',
    WORKTREE_RESERVED:'Arbetskopian används redan av ett annat arbete.',
    WORKTREE_PROTECTED:'Den här arbetskopian är skyddad. Skapa en ny.',
    REQUEST_ALREADY_SENT:'Begäran kan redan ha skickats. Kontrollera konversationslistan.',
    CLIENT_SERVICE_UNAVAILABLE:'Codex-tjänsten är inte tillgänglig just nu.'
  };
  function friendly(error) { return messages[error?.message] || 'Åtgärden kunde inte slutföras. Kontrollera status och försök igen.'; }
  function call(fn) { return Promise.resolve().then(fn).catch(e => notice(friendly(e), true)); }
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
    } catch (e) { notice(friendly(e), true); }
  }
  function accountChoice() {
    return overview?.preferredAccount || (overview?.accounts.length === 1 ? overview.accounts[0].id : '');
  }
  async function refresh() {
    overview = await rpc('overview'); renderSide(); renderWaits(overview.pending || []);
  }
  async function checkAccount(accountId) {
    const r = await rpc('account', { accountId });
    accountInfo.set(accountId, r); return r;
  }
  function showAccounts() {
    if (accountDialog?.isConnected) { accountDialog.showModal(); return; }
    const dialog = el('dialog', null, 'client-dialog'); accountDialog = dialog;
    const head = el('div', null, 'client-dialog-head');
    head.append(el('h2', 'Codex-konton'), button('Stäng', () => dialog.close()));
    const intro = el('p', 'Lägg till ett konto och logga in med ChatGPT. Codex kan sedan välja konto för nya arbeten.', 'client-muted');
    const rows = el('div', null, 'client-account-list');
    const form = el('form', null, 'client-account-form');
    const label = el('label', 'Namn på det nya kontot');
    const name = el('input'); name.placeholder = 'Till exempel Privat'; name.required = true;
    try { name.value = sessionStorage.getItem('codex-account-draft') || ''; } catch {}
    name.oninput = () => { try { sessionStorage.setItem('codex-account-draft', name.value); } catch {} };
    label.append(name);
    const add = el('button', 'Lägg till konto', 'button'); add.type = 'submit';
    form.append(label, add);
    form.onsubmit = e => {
      e.preventDefault(); const value = name.value.trim(); if (!value) return;
      add.disabled = true;
      void call(async () => {
        try {
          const a = await rpc('register', { name: value });
          if (name.value.trim() === value) { name.value = ''; try { sessionStorage.removeItem('codex-account-draft'); } catch {} }
          await checkAccount(a.id).catch(() => {});
          await refresh(); renderAccounts(); notice('Kontot är tillagt. Logga in för att använda det.');
        } finally { add.disabled = false; }
      });
    };
    const choiceLabel = el('label', 'Konto för nya arbeten'), choice = select('Konto för nya arbeten');
    choiceLabel.append(choice);
    choice.onchange = () => call(async () => {
      await rpc('preference', { accountId: choice.value || null }); await refresh(); notice('Kontovalet är sparat');
    });
    function quotaText(window, fallback) {
      if (!window || !Number.isFinite(window.usedPercent)) return null;
      const minutes = window.windowDurationMins;
      const label = minutes === 300 ? '5 timmar' : minutes === 10080 ? 'Vecka' : fallback;
      const left = Math.max(0, Math.min(100, 100 - window.usedPercent));
      const reset = window.resetsAt ? new Intl.DateTimeFormat('sv-SE', { dateStyle:'short', timeStyle:'short' }).format(new Date(window.resetsAt * 1000)) : null;
      return label + ': ' + left + ' % kvar' + (reset ? ' · återställs ' + reset : '');
    }
    function renderAccounts() {
      if (!dialog.isConnected) return;
      rows.replaceChildren();
      choice.replaceChildren(); option(choice, '', 'Automatiskt');
      for (const a of overview?.accounts || []) option(choice, a.id, a.name);
      choice.value = overview?.preferredAccount || '';
      for (const a of overview?.accounts || []) {
        const info = accountInfo.get(a.id);
        const row = el('article', null, 'client-account-card');
        const title = el('div', null, 'client-account-heading');
        title.append(el('strong', a.name), el('span', info?.account ? 'Inloggad' : info?.error ? 'Status kunde inte hämtas' : info ? 'Utloggad' : 'Kontrollerar…',
          'client-badge' + (info?.account ? ' online' : '')));
        row.append(title);
        if (info?.account) {
          if (info.account.email) row.append(el('p', info.account.email, 'client-muted'));
          const limits = info.limits?.rateLimits;
          for (const line of [quotaText(limits?.primary, 'Första perioden'), quotaText(limits?.secondary, 'Andra perioden')])
            if (line) row.append(el('p', line, 'client-quota'));
          row.append(button('Logga ut', () => call(async () => {
            if (!confirm('Logga ut? Konversationerna finns kvar och kan öppnas när du loggar in på samma konto igen.')) return;
            await rpc('logout', { accountId: a.id }); loginInfo.delete(a.id);
            await checkAccount(a.id); await refresh(); renderAccounts();
          })));
        } else if (loginInfo.has(a.id)) {
          row.append(el('p', '1. Öppna standardwebbläsaren. 2. Ange koden nedan.'),
            el('strong', loginInfo.get(a.id), 'client-login-code'),
            button('Kopiera kod', () => navigator.clipboard.writeText(loginInfo.get(a.id))),
            button('Öppna standardwebbläsaren', () => call(async () => {
              await rpc('open-login', { accountId: a.id }); notice('Inloggningen öppnas i standardwebbläsaren');
            })));
        } else if (info?.error) {
          row.append(button('Försök igen', () => call(async () => { await checkAccount(a.id); renderAccounts(); })));
        } else if (info) {
          row.append(button('Logga in', () => call(async () => {
            const r = await rpc('login', { accountId: a.id });
            loginInfo.set(a.id, r.userCode); renderAccounts();
          })));
        }
        rows.append(row);
      }
    }
    dialog.renderAccounts = renderAccounts;
    dialog.append(head, intro, rows, form, choiceLabel);
    document.body.append(dialog);
    dialog.onclose = () => { dialog.remove(); accountDialog = null; };
    dialog.showModal(); renderAccounts();
    void call(async () => {
      await Promise.all((overview?.accounts || []).map(a => checkAccount(a.id).catch(() => accountInfo.set(a.id, { error: true }))));
      renderAccounts();
    });
  }
  function renderSide() {
    if (!sideParts) {
      side.append(el('h2', 'Konversationer'), button('＋ Ny konversation', () => newThread()));
      const search = el('input'); search.placeholder = 'Sök konversationer'; search.value = threadSearch;
      const list = el('div', null, 'client-thread-list');
      const inbox = el('div', null, 'client-inbox');
      side.append(inbox, search, list, button('Hantera konton', showAccounts));
      sideParts = { search, list, inbox };
      search.oninput = () => { threadSearch = search.value; renderSide(); };
    }
    const { search, list, inbox } = sideParts;
    inbox.replaceChildren(el('strong', 'Inkorg'));
    const entries = [];
    for (const t of overview?.threads || []) {
      const status = overview.status?.[t.threadId];
      const kind = ['waiting-input','waiting-approval'].includes(status) ? 'Väntar på mig' :
        ['failed','interrupted'].includes(status) ? 'Tekniskt problem' : status === 'unknown' ? 'Okänd status' :
        t.completedAt > (t.readAt || 0) ? 'Nytt resultat' : null;
      if (kind && !t.archived) entries.push({ t, kind });
    }
    inbox.append(el('small', entries.length + ' uppmärksamhetsbehov'));
    for (const {t, kind} of entries) inbox.append(button(kind + ' · ' + (t.title || t.threadId.slice(0, 8)), () => call(() => openThread(t))));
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
        const b = button((running ? '● ' : t.completedAt > (t.readAt || 0) ? '• ' : '') +
          (t.title || t.threadId.slice(0, 12)), () => call(() => openThread(t)));
        b.title = statusLabels[overview.status?.[t.threadId]] || 'Redo';
        if (['waiting-approval','waiting-input','unknown','failed'].includes(overview.status?.[t.threadId]))
          b.append(el('small', ' · ' + b.title));
        b.className = 'client-thread' + (selected?.threadId === t.threadId ? ' selected' : '');
        group.append(b);
      }
      list.append(group);
    }
    if (!groups.size) list.append(el('p', 'Inga konversationer ännu.', 'client-muted'));
    accountDialog?.renderAccounts?.();
  }
  function newThread() {
    saveDraft();
    toolbar.replaceChildren(); history.replaceChildren(); waits.replaceChildren();
    ++selectionVersion; opening = false; selected = null; active = false; items.clear(); composer.hidden = true;
    const form = el('form', null, 'client-new');
    const heading = el('h2', 'Ny konversation');
    const intro = el('p', 'Välj projekt och beskriv vad Codex ska göra.', 'client-muted');
    const project = select('Projekt'); option(project, '', 'Välj projekt');
    for (const p of data()?.projects || []) option(project, p.id, p.name);
    const projectLabel = el('label', 'Projekt'); projectLabel.append(project);
    const prompt = el('textarea'); prompt.rows = 7; prompt.placeholder = 'Vad vill du att Codex ska hjälpa till med?';
    const promptLabel = el('label', 'Meddelande'); promptLabel.append(prompt);
    try { prompt.value = sessionStorage.getItem('codex-new-draft') || ''; } catch {}
    prompt.oninput = () => { try { sessionStorage.setItem('codex-new-draft', prompt.value); } catch {} };
    const advanced = el('details', null, 'client-advanced'); advanced.append(el('summary', 'Fler inställningar'));
    const account = select('Konto'); option(account, '', 'Automatiskt');
    for (const a of overview?.accounts || []) option(account, a.id, a.name);
    const accountLabel = el('label', 'Konto'); accountLabel.append(account);
    const modelLabel = el('label', 'Modell'); modelLabel.append(model);
    const effortLabel = el('label', 'Resonemang'); effortLabel.append(effort);
    const write = el('input'); write.type = 'checkbox';
    const writeLabel = el('label', null, 'client-check'); writeLabel.append(write, document.createTextNode('Tillåt filändringar i en separat arbetskopia'));
    const tree = select('Arbetskopia'); option(tree, '', 'Skapa en ny vid start');
    const treeLabel = el('label', 'Arbetskopia'); treeLabel.append(tree); treeLabel.hidden = true;
    const task = select('Utvecklingsuppgift'); option(task, '', 'Ingen befintlig uppgift');
    const taskLabel = el('label', 'Koppla till uppgift'); taskLabel.append(task); taskLabel.hidden = true;
    function trees() {
      tree.replaceChildren(); option(tree, '', 'Skapa en ny vid start');
      task.replaceChildren(); option(task, '', 'Ingen befintlig uppgift');
      for (const t of (data()?.tasks || []).filter(t => t.projectId === project.value)) option(task, t.id, t.title);
      for (const t of (data()?.worktrees || []).filter(t => t.projectId === project.value && !t.protected))
        option(tree, t.id, t.branch || t.path);
    }
    project.onchange = trees; trees();
    write.onchange = () => { treeLabel.hidden = taskLabel.hidden = !write.checked; };
    account.onchange = () => call(() => loadModels(account.value || accountChoice()));
    advanced.append(accountLabel, modelLabel, effortLabel, writeLabel, treeLabel, taskLabel);
    const submit = el('button', 'Starta och skicka', 'button client-primary'); submit.type = 'submit';
    const startId = crypto.randomUUID(); let submitted = false, preparedTreeId = null;
    form.onsubmit = e => {
      e.preventDefault(); if (submitted) return;
      const value = prompt.value.trim();
      if (!project.value || !value) { notice('Välj projekt och skriv ett meddelande.', true); return; }
      submitted = true; submit.disabled = true;
      void call(async () => {
        let started;
        try {
          let treeId = write.checked ? tree.value || null : null;
          if (write.checked && !treeId) {
            preparedTreeId ||= (await rpc('worktree', { projectId: project.value })).id;
            treeId = preparedTreeId;
          }
          else if (treeId) {
            const chosen = (data()?.worktrees || []).find(t => t.id === treeId);
            if (chosen && !chosen.registered) treeId = (await rpc('register-tree', { projectId: project.value, path: chosen.path })).id;
          }
          const modelChoice = model.value || null, effortChoice = effort.value || null;
          started = await rpc('start', { projectId: project.value, worktreeId: treeId, writable: write.checked,
            taskId: write.checked ? task.value || null : null, title: 'Codex-arbete',
            accountId: account.value || null, model: modelChoice, requestId: startId });
          const fields = { accountId: started.accountId, threadId: started.thread.id };
          await refresh(); await openThread(fields);
          input.value = value;
          await rpc('send', { ...fields, text: value, model: modelChoice, effort: effortChoice, requestId: crypto.randomUUID() });
          input.value = ''; try { sessionStorage.removeItem('codex-new-draft'); } catch {}
        } catch (error) {
          if (started) notice(friendly(error) + ' Kontrollera tråden före nytt försök.', true);
          else notice(friendly(error), true);
          throw error;
        } finally { submitted = false; submit.disabled = false; }
      });
    };
    form.append(heading, intro, projectLabel, promptLabel, advanced, submit);
    toolbar.append(form); renderSide(); void call(() => loadModels(accountChoice()));
  }
  function putItem(item) {
    if (!item?.id) return;
    const old = items.get(item.id);
    items.set(item.id, { ...old, ...item });
  }
  async function openThread(t) {
    saveDraft(); restoreDraft(t);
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
    const recorded = overview?.threads.find(x => x.threadId === t.threadId);
    if (recorded) recorded.readAt = Date.now();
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
    renderHistory(); history.scrollTop = scrollPositions.get(draftKey(t)) ?? history.scrollHeight; renderSide(); await loadModels(t.accountId);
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
          const label = el('label', (q.header ? q.header + ' · ' : '') + q.question);
          const field = el(q.options?.length ? 'select' : 'input');
          if (q.options?.length) {
            option(field, '', 'Välj svar');
            for (const o of q.options) option(field, o.label, o.label + (o.description ? ' · ' + o.description : ''));
            if (q.isOther) {
              option(field, '__other__', 'Eget svar');
              const other = el('input'); other.placeholder = 'Eget svar'; other.hidden = true;
              field.onchange = () => { other.hidden = field.value !== '__other__'; };
              fields[q.id] = () => field.value === '__other__' ? other.value : field.value;
              label.append(field, other);
            }
          } else if (q.isSecret) field.type = 'password';
          fields[q.id] ||= () => field.value;
          if (!field.parentNode) label.append(field);
          box.append(label);
        }
        box.append(button('Svara', () => call(async () => {
          await rpc('respond', { key: p.key, answers: Object.fromEntries(Object.entries(fields).map(([k,read]) => [k,read()])) });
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
      if (selected && draftKey(selected) === draftKey(fields)) {
        if (input.value === value) input.value = ''; images = []; imageInput.value = ''; renderImages(); saveDraft();
      }
    } catch (e) { notice(e.message + ' · Kontrollera trådens status före nytt försök.', true); }
    finally { send.disabled = steer.disabled = false; }
  }
  composer.onsubmit = e => { e.preventDefault(); void submit(); };
  async function addImages(files) {
    for (const f of [...files].slice(0, 4 - images.length)) {
      if (!['image/png','image/jpeg','image/webp','image/gif'].includes(f.type) || f.size > 1400000) throw Error('Bilden är för stor eller har fel format');
      images.push(await new Promise((resolve, reject) => {
        const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(f);
      }));
    }
    renderImages(); saveDraft();
  }
  imageInput.onchange = () => call(() => addImages(imageInput.files));
  composer.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
    if (files.length) { e.preventDefault(); void call(() => addImages(files)); }
  });
  composer.addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  composer.addEventListener('drop', e => {
    if (e.dataTransfer?.files.length) { e.preventDefault(); void call(() => addImages(e.dataTransfer.files)); }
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
