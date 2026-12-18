// Project navigation is shared by the desktop and mobile clients.
const paths = {
  folder: 'M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  down: 'm7 10 5 5 5-5', right: 'm10 7 5 5-5 5',
  plus: 'M12 5v14M5 12h14', more: 'M5 12h.01M12 12h.01M19 12h.01',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k,v] of Object.entries({viewBox:'0 0 24 24', width:'16', height:'16', fill:'none',
    stroke:'currentColor', 'stroke-width':name === 'more' ? '3' : '1.7', 'stroke-linecap':'round',
    'stroke-linejoin':'round', 'aria-hidden':'true'})) svg.setAttribute(k,v);
  const p = document.createElementNS(svg.namespaceURI, 'path'); p.setAttribute('d', paths[name]); svg.append(p);
  return svg;
}
function node(tag, cls, text) {
  const n = document.createElement(tag); if (cls) n.className = cls;
  if (text != null) n.textContent = text; return n;
}
function action(label, glyph, fn) {
  const b = node('button', 'project-nav-icon'); b.type = 'button'; b.title = label;
  b.setAttribute('aria-label', label); b.append(icon(glyph)); b.onclick = fn; return b;
}
export function threadKey(t) { return t.legacy ? t.instanceId + ':' + t.threadId : t.accountId + ':' + t.threadId; }
// Older Desktop records remain read-only until their profile ownership is verified.
export function workspaceThreads(client = [], legacy = []) {
  const owned = new Set(client.map(t => t.threadId));
  return [...client, ...legacy.filter(t => !owned.has(t.id)).map(t => ({
    threadId:t.id, instanceId:t.instanceId, accountId:'legacy:' + t.instanceId,
    projectId:t.project?.id || '__legacy_unlinked', title:t.title, archived:t.archived,
    lastActivityAt:t.lastActivityAt, activity:t.activity, legacy:true
  }))];
}
export function createBadgeLookup(overview = {}) {
  const pending = new Map();
  for (const request of overview.pending || []) {
    if (!request.threadId) continue;
    const type = /approval/i.test(request.method) ? 'Godkännande' : 'Fråga';
    if (!pending.has(request.threadId) || type === 'Godkännande') pending.set(request.threadId, type);
  }
  const labels = {'waiting-approval':'Godkännande', 'waiting-input':'Fråga', unknown:'Okänd status', failed:'Fel'};
  return t => {
    if (t.legacy) {
      const state = t.activity?.state;
      const label = {running:'Pågår',failed:'Fel',interrupted:'Avbruten',limited:'Kvotproblem',unknown:'Okänd',uncertain:'Osäker'}[state];
      const recent = Number.isFinite(t.activity?.observedAtMs) && Date.now() - t.activity.observedAtMs < 48 * 3600000;
      return {text:label ? 'Äldre · ' + label : 'Äldre',
        kind:recent && state === 'running' ? 'running' : recent && state === 'failed' ? 'failed' : 'legacy'};
    }
    const state = overview.status?.[t.threadId];
    if (pending.has(t.threadId)) return { text:pending.get(t.threadId), kind:'attention' };
    if (labels[state]) return { text:labels[state], kind:state === 'failed' ? 'failed' : 'attention' };
    if (overview.turns?.[t.threadId] && ['running','tool'].includes(state)) return { text:'Arbetar', kind:'running' };
    if (state==='interrupted') return {text:'Avbruten',kind:'attention'};
    if (state==='completed') return {text:'Avslutad',kind:'unread'};
    if (state==='queued') return {text:'Köad',kind:'attention'};
    if (t.completedAt > (t.readAt || 0)) return { text:'Oläst', kind:'unread' };
    return null;
  };
}
export function threadBadge(t, overview) { return createBadgeLookup(overview || {})(t); }
function timestamp(t) {
  const value = t.updatedAt || t.lastActivityAt || t.completedAt || t.createdAt;
  return typeof value === 'number' ? value : Date.parse(value) || 0;
}
export function buildGroups({projects = [], threads = [], query = '', sort = 'recent', filter = 'all', pinned = [], overview = {}}) {
  const q = query.trim().toLocaleLowerCase('sv-SE'), pinSet = new Set(pinned);
  const badgeFor = createBadgeLookup(overview);
  const groups = new Map(projects.map(p => [p.id, {id:p.id, project:p, threads:[]}]));
  const projectsById = new Map(projects.map(p => [p.id, p]));
  const pinnedGroup = {id:'', project:null, threads:[]};
  for (const t of threads) {
    if (t.archived) continue;
    const project = projectsById.get(t.projectId);
    if (filter === 'hidden' ? !project?.hidden : project?.hidden && !q) continue;
    const badge = badgeFor(t);
    if (filter === 'attention' && (!badge || badge.kind === 'legacy')) continue;
    if (q && ![t.title, t.threadId, project?.name].filter(Boolean).join(' ').toLocaleLowerCase('sv-SE').includes(q)) continue;
    if (filter !== 'hidden' && (pinSet.has(threadKey(t)) || pinSet.has(t.threadId))) { pinnedGroup.threads.push(t); continue; }
    if (!groups.has(t.projectId)) groups.set(t.projectId, {id:t.projectId, project:null, threads:[]});
    groups.get(t.projectId).threads.push(t);
  }
  const compare = (a,b) => sort === 'name'
    ? (a.title || a.threadId).localeCompare(b.title || b.threadId, 'sv-SE')
    : timestamp(b) - timestamp(a) || (a.title || a.threadId).localeCompare(b.title || b.threadId, 'sv-SE');
  const result = [...groups.values()].filter(g => {
    if (filter === 'hidden') return Boolean(g.project?.hidden && (!q || g.threads.length || g.project.name?.toLocaleLowerCase('sv-SE').includes(q)));
    if (g.project?.hidden && !q) return false;
    return g.threads.length || (!q && filter === 'all' && g.project) ||
      (q && g.project?.name?.toLocaleLowerCase('sv-SE').includes(q));
  });
  for (const g of result) g.threads.sort(compare);
  const latest = new Map(result.map(g => [g.id, g.threads.reduce((max,t) => Math.max(max, timestamp(t)), 0)]));
  result.sort((a,b) => Number(Boolean(b.project?.pinned)) - Number(Boolean(a.project?.pinned)) ||
    (sort === 'recent' ? latest.get(b.id) - latest.get(a.id) : 0) ||
    (a.project?.name || a.id || '').localeCompare(b.project?.name || b.id || '', 'sv-SE'));
  if (pinnedGroup.threads.length) { pinnedGroup.threads.sort(compare); result.unshift(pinnedGroup); }
  return result;
}
function readPref(key, fallback) {
  try { return localStorage.getItem('codex-nav-' + key) || fallback; } catch { return fallback; }
}
function writePref(key, value) {
  try { localStorage.setItem('codex-nav-' + key, value); } catch {}
}
export function mountProjectNavigation(host, callbacks) {
  const search = node('input', 'project-nav-search'); search.type = 'search';
  search.placeholder = 'Sök projekt och konversationer'; search.setAttribute('aria-label', search.placeholder);
  const header = node('div', 'project-nav-header');
  header.append(node('h2', '', 'Projekt'));
  const sort = node('select', 'project-nav-sort'); sort.setAttribute('aria-label', 'Sortera konversationer');
  for (const [value,label] of [['recent','Senaste'], ['name','Namn']]) {
    const o = node('option', '', label); o.value = value; sort.append(o);
  }
  sort.value = readPref('sort', 'recent');
  const filter = node('select', 'project-nav-filter'); filter.setAttribute('aria-label', 'Filtrera konversationer');
  for (const [value,label] of [['all','Alla'], ['attention','Med status'], ['hidden','Dolda projekt']]) {
    const o = node('option', '', label); o.value = value; filter.append(o);
  }
  filter.value = readPref('filter', 'all');
  header.append(sort, filter);
  const list = node('div', 'project-nav-list');
  host.append(search, header, list);
  let snapshot = {}, menu = null, lastSignature = '', open = new Map(), limits = new Map(), groupLimit = 40;
  try { open = new Map(JSON.parse(readPref('open', '[]'))); } catch {}
  function closeMenu() { if (menu) { menu.remove(); menu = null; queueMicrotask(() => render()); } }
  function showMenu(event, entries, anchor) {
    event.preventDefault(); event.stopPropagation(); closeMenu();
    menu = node('div', 'project-nav-menu'); menu.setAttribute('role','menu');
    for (const [label, fn] of entries) {
      const item = node('button', '', label); item.type = 'button'; item.setAttribute('role','menuitem');
      item.onclick = () => { closeMenu(); void fn(); }; menu.append(item);
    }
    document.body.append(menu);
    const rect = anchor.getBoundingClientRect();
    const x = event.type === 'contextmenu' ? event.clientX : rect.left;
    const y = event.type === 'contextmenu' ? event.clientY : rect.bottom;
    menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px';
    menu.firstChild?.focus();
    menu.onkeydown = e => {
      const buttons = [...menu.querySelectorAll('button')], index = buttons.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); anchor.focus(); }
      else if (['ArrowDown','ArrowUp','Home','End'].includes(e.key)) {
        e.preventDefault(); const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 :
          (index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next].focus();
      } else if (e.key === 'Tab') closeMenu();
    };
  }
  const outside = e => { if (menu && !menu.contains(e.target)) closeMenu(); };
  document.addEventListener('pointerdown', outside);
  function render(force = false) {
    // Keep an open menu stable while live status updates arrive.
    if (menu && !force) return;
    const args = {...snapshot, query:search.value, sort:sort.value, filter:filter.value};
    // Avoid replacing focused controls or closing menus during unchanged polling updates.
    const signature = JSON.stringify([args.projects, args.threads, args.pinned, args.selectedKey,
      args.overview?.status, args.overview?.turns, args.overview?.pending, args.query, args.sort, args.filter]);
    if (!force && signature === lastSignature) return;
    lastSignature = signature; closeMenu(); list.replaceChildren();
    const groups = buildGroups(args);
    const badgeFor = createBadgeLookup(args.overview || {});
    const shown = groups.slice(0, groupLimit);
    const selectedGroup = groups.find(g => g.threads.some(t => threadKey(t) === args.selectedKey));
    if (selectedGroup && !shown.includes(selectedGroup)) shown.push(selectedGroup);
    for (const g of shown) {
      const section = node('section', 'project-nav-group');
      const row = node('div', 'project-nav-group-row');
      const toggle = node('button', 'project-nav-group-toggle'); toggle.type = 'button';
      const expanded = open.get(g.id) ?? true;
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.append(icon(expanded ? 'down' : 'right'));
      if (g.id) toggle.append(icon('folder'));
      toggle.append(node('span', 'project-nav-name', g.id ? g.project?.name || (g.id === '__legacy_unlinked' ? 'Äldre utan projekt' : g.id) : 'Fästa konversationer'));
      const badges = g.threads.map(badgeFor).filter(Boolean);
      if (badges.length) {
        const counts = node('span', 'project-nav-count', String(badges.length));
        counts.title = 'Konversationer med status'; toggle.append(counts);
      }
      const children = node('div', 'project-nav-threads'); children.hidden = !expanded;
      toggle.onclick = () => {
        const next = toggle.getAttribute('aria-expanded') !== 'true';
        open.set(g.id, next); writePref('open', JSON.stringify([...open]));
        toggle.setAttribute('aria-expanded', String(next)); children.hidden = !next;
        toggle.firstChild.replaceWith(icon(next ? 'down' : 'right'));
      };
      row.append(toggle);
      if (g.project) {
        row.append(action('Ny konversation i ' + g.project.name, 'plus', () => callbacks.create(g.project.id)));
        const entries = [[g.project.pinned ? 'Lossa projekt' : 'Fäst projekt', () => callbacks.pinProject(g.project)],
          [g.project.hidden ? 'Visa projekt' : 'Dölj projekt', () => callbacks.hideProject(g.project)]];
        const more = action('Projektmeny för ' + g.project.name, 'more', e => showMenu(e, entries, more));
        row.append(more); row.oncontextmenu = e => showMenu(e, entries, more);
      }
      section.append(row, children);
      const limit = limits.get(g.id) || 8;
      const visibleThreads = g.threads.slice(0, limit);
      const selectedThread = g.threads.find(t => threadKey(t) === args.selectedKey);
      if (selectedThread && !visibleThreads.includes(selectedThread)) visibleThreads.push(selectedThread);
      for (const t of visibleThreads) {
        const threadRow = node('div', 'project-nav-thread-row');
        const b = node('button', 'project-nav-thread'); b.type = 'button';
        const selected = threadKey(t) === args.selectedKey;
        if (selected) { b.classList.add('selected'); b.setAttribute('aria-current','page'); }
        const title = t.title || t.threadId.slice(0, 12); b.title = title;
        b.append(node('span', 'project-nav-name', title));
        const badge = badgeFor(t);
        if (badge) {
          const status=node('span','project-nav-status '+badge.kind,badge.text);
          if (badge.kind==='running' && !t.legacy) {
            const spinner=node('span','project-nav-working'); spinner.setAttribute('aria-hidden','true');
            status.prepend(spinner);
          }
          b.append(status);
        }
        b.onclick = () => callbacks.open(t);
        const isPinned = (args.pinned || []).includes(threadKey(t)) || (args.pinned || []).includes(t.threadId);
        const entries = [[isPinned ? 'Lossa konversation' : 'Fäst konversation', () => callbacks.pinThread(t, !isPinned)],
          ...(t.legacy ? [] : [['Byt namn', () => callbacks.rename(t)], ['Arkivera', () => callbacks.archive(t)]])];
        const more = action('Konversationsmeny för ' + title, 'more', e => showMenu(e, entries, more));
        threadRow.oncontextmenu = e => showMenu(e, entries, more);
        threadRow.append(b, more); children.append(threadRow);
      }
      if (g.threads.length > limit) {
        const more = node('button', 'project-nav-load', 'Visa fler (' + (g.threads.length - limit) + ')');
        more.type = 'button'; more.onclick = () => { limits.set(g.id, limit + 24); render(true); }; children.append(more);
      }
      list.append(section);
    }
    if (groups.length > groupLimit) {
      const more = node('button', 'project-nav-load', 'Visa fler projekt (' + (groups.length - groupLimit) + ')');
      more.type = 'button'; more.onclick = () => { groupLimit += 40; render(true); }; list.append(more);
    }
    if (!groups.length) list.append(node('p', 'project-nav-empty', 'Inga konversationer matchar.'));
  }
  search.oninput = () => { groupLimit = 40; render(); }; sort.onchange = () => { groupLimit = 40; writePref('sort', sort.value); render(); };
  filter.onchange = () => { groupLimit = 40; writePref('filter', filter.value); render(); };
  return { update(value) { snapshot = value; render(); }, destroy() { closeMenu(); document.removeEventListener('pointerdown', outside); } };
}
