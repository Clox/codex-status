// Desktop layout preferences stay on this device. Conversation state stays on the server.
export function mountWorkspaceLayout(host) {
  const sidebar = document.getElementById('main-sidebar');
  const header = document.querySelector('.topbar');
  if (!sidebar || !header) return () => {};
  const body = document.body;
  const mobileClose = document.createElement('button');
  mobileClose.type = 'button'; mobileClose.className = 'workspace-mobile-close';
  mobileClose.textContent = '×'; mobileClose.setAttribute('aria-label', 'Stäng navigation');
  mobileClose.onclick = () => document.dispatchEvent(new Event('codex-navigation-selected'));
  sidebar.append(mobileClose);
  const read = key => { try { return localStorage.getItem('codex-workspace-' + key); } catch { return null; } };
  const save = (key, value) => { try { localStorage.setItem('codex-workspace-' + key, String(value)); } catch {} };
  let width = Number(read('width')) || 300;
  let collapsed = read('collapsed') === 'true';
  const toggle = document.createElement('button');
  toggle.type = 'button'; toggle.className = 'workspace-toggle';
  const handle = document.createElement('div');
  handle.className = 'workspace-resize'; handle.tabIndex = 0;
  handle.setAttribute('role', 'separator'); handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-label', 'Ändra navigeringens bredd');
  handle.setAttribute('aria-valuemin', '240'); handle.setAttribute('aria-valuemax', '440');
  function apply() {
    width = Math.max(240, Math.min(440, Math.round(width)));
    body.style.setProperty('--workspace-sidebar-width', width + 'px');
    body.classList.toggle('workspace-sidebar-collapsed', collapsed);
    toggle.textContent = collapsed ? 'Visa navigation' : 'Dölj navigation';
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-controls', 'main-sidebar');
    handle.setAttribute('aria-valuenow', String(width));
  }
  toggle.onclick = () => { collapsed = !collapsed; save('collapsed', collapsed); apply(); };
  let dragging = false;
  handle.onpointerdown = e => {
    if (e.button !== 0) return;
    dragging = true; handle.setPointerCapture(e.pointerId); e.preventDefault();
    body.classList.add('workspace-resizing');
  };
  handle.onpointermove = e => { if (dragging) { width = Math.min(e.clientX, window.innerWidth * .42); apply(); } };
  const finish = () => {
    if (!dragging) return;
    dragging = false; body.classList.remove('workspace-resizing'); save('width', width);
  };
  handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = finish;
  handle.onkeydown = e => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    width = e.key === 'Home' ? 240 : e.key === 'End' ? 440 : width + (e.key === 'ArrowLeft' ? -20 : 20);
    apply(); save('width', width);
  };
  const viewport = window.visualViewport;
  const syncViewport = () => {
    if (viewport && window.matchMedia('(max-width: 850px)').matches && viewport.scale === 1 &&
        window.innerHeight - viewport.height > 80) {
      body.style.setProperty('--workspace-viewport-height', Math.round(viewport.height) + 'px');
    } else body.style.removeProperty('--workspace-viewport-height');
  };
  viewport?.addEventListener('resize', syncViewport); window.addEventListener('resize', syncViewport);
  syncViewport();
  header.prepend(toggle); sidebar.append(handle); apply();
  return () => {
    finish(); toggle.remove(); handle.remove();
    viewport?.removeEventListener('resize', syncViewport); window.removeEventListener('resize', syncViewport);
    body.style.removeProperty('--workspace-viewport-height'); mobileClose.remove();
    body.classList.remove('workspace-sidebar-collapsed');
    body.style.removeProperty('--workspace-sidebar-width');
  };
}
