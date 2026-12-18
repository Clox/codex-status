'use strict';
const form = document.getElementById('pair-form');
const code = document.getElementById('pair-code');
const status = document.getElementById('pair-status');
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.has('code')) {
  code.value = fragment.get('code').slice(0, 12);
  history.replaceState(null, '', '/pair');
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button'); button.disabled = true;
  status.textContent = 'Parkopplar…';
  try {
    const response = await fetch('/pair/exchange', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: code.value, name: document.getElementById('device-name').value }) });
    if (!response.ok) {
      status.textContent = response.status === 429 ? 'För många försök. Vänta en minut och försök igen.' :
        'Koden är ogiltig eller har gått ut. Skapa en ny kod på datorn.';
      return;
    }
    location.replace('/');
  } catch {
    status.textContent = 'Ingen kontakt med tjänsten. Kontrollera Tailscale och försök igen.';
  } finally { button.disabled = false; }
});
