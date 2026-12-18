'use strict';
if (location.hostname.endsWith('.ts.net')) {
  const manifest = document.createElement('link'); manifest.rel = 'manifest'; manifest.href = '/manifest.webmanifest';
  document.head.append(manifest);
  const icon = document.createElement('link'); icon.rel = 'icon'; icon.href = '/mobile-icon.svg'; document.head.append(icon);
  const apple = document.createElement('link'); apple.rel = 'apple-touch-icon'; apple.href = '/mobile-icon-180.png'; document.head.append(apple);
  const banner = document.createElement('div'); banner.id = 'mobile-connection'; banner.hidden = true;
  banner.setAttribute('role', 'status'); document.body.append(banner);
  function offline() { banner.textContent = 'Ingen kontakt. Kontrollera Tailscale. Återansluter när nätverket är tillgängligt.'; banner.hidden = false; }
  let checking = false, retry;
  async function check() {
    if (checking) return;
    checking = true;
    try {
      const response = await fetch('/api/bootstrap', { cache: 'no-store' });
      if (document.body.dataset.offline && (response.ok || response.status === 401)) {
        location.replace(location.pathname === '/pair' ? '/pair' : '/' + location.hash);
        return;
      }
      if (response.status === 401) {
        banner.replaceChildren(document.createTextNode('Parkopplingen behöver förnyas. '));
        const link = document.createElement('a'); link.href = '/pair'; link.textContent = 'Parkoppla igen'; banner.append(link);
        banner.hidden = false; return;
      }
      if (!response.ok) return offline();
      banner.hidden = true;
    } catch { offline(); }
    finally {
      checking = false;
      clearTimeout(retry);
      if (document.body.dataset.offline) retry = setTimeout(() => void check(), 3000);
    }
  }
  window.addEventListener('offline', offline);
  window.addEventListener('online', () => void check());
  window.addEventListener('pageshow', () => void check());
  if (!navigator.onLine) offline();
  void check();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void check(); });
  setInterval(() => void check(), 30000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/mobile-sw.js').catch(() => {});
}
