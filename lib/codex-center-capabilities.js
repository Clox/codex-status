'use strict';

const { spawnSync } = require('node:child_process');

// Public terminal entry points and their graphical coverage. Internal workers
// remain listed so that changes to the terminal surface can be audited.
const CAPABILITIES = [
  ['Konton och kvoter', 'codex-account-manager', 'Visning och simulering'],
  ['Kontobyte', 'codex-account', 'Simulering'],
  ['Kontotillstånd', 'codex-account-state', 'Visning'],
  ['Kontoväxlingens kärna', 'codex-account-switch-core', 'Avstängd'],
  ['Kvotcache', 'codex-usage-refresh', 'Visning'],
  ['Kvotövervakning', 'codex-usage-watch', 'Visning'],
  ['Kvotannotering', 'codex-usage-annotate', 'Visning'],
  ['Kvotstart', 'codex-usage-launch', 'Avstängd'],
  ['Sparade återställningar', 'codex-reset-credits-refresh', 'Visning från cache'],
  ['Femtimmarsaktivering', 'codex-five-hour-activate', 'Förhandsvisning'],
  ['Femtimmarsarbetare', 'codex-five-hour-activation-worker', 'Avstängd'],
  ['Veckoaktivering', 'codex-weekly-activate', 'Förhandsvisning'],
  ['Autentiseringsreparation', 'codex-auth-repair', 'Förhandsvisning'],
  ['Instanshantering', 'codex-instance', 'Visning'],
  ['Instansobservation', 'codex-instance-observe', 'Visning'],
  ['Körningsobservation', 'codex-turn-observer', 'Visning'],
  ['AUTO', 'codex-auto-continue', 'Simulering'],
  ['Återupptagning', 'codex-manual-resume', 'Förhandsvisning'],
  ['Fortsättningsutkast', 'codex-continuation-drafts', 'Avstängd'],
  ['Kvotavbrott', 'codex-quota-transition', 'Visning'],
  ['Uppmärksamhet', 'codex-status-attention', 'Visning och lokal kvittering'],
  ['Inställningar', 'codex-status-preferences', 'Lokal simulering'],
  ['Statuskopiering', 'codex-status-copy', 'Visning'],
  ['Terminalvy', 'codex-status-viewport', 'Grafisk vy'],
  ['VS Code-normalisering', 'codex-vscode-normalize', 'Avstängd'],
  ['Desktop-verifiering', 'codex-desktop-atspi', 'Avstängd'],
  ['Kontrollcenter', 'codex-center', 'Lokal samordning'],
  ['Desktop-start', 'codex-center-open', 'Avstängd i DEV'],
  ['DEV-inventering', 'codex-center-dev-inventory.js', 'Bakgrundsinventering'],
  ['DEV-processavläsning', 'codex-center-dev-processes.js', 'Bakgrundsinventering'],
  ['DEV-tjänst', 'codex-center-dev-server.js', 'Grafisk vy'],
  ['DEV-sandbox', 'codex-center-dev-seccomp.py', 'Teknisk komponent'],
  ['DEV-start', 'codex-center-dev-run', 'Grafisk start'],
  ['DEV-systemfält', 'codex-center-dev-tray.py', 'Grafisk vy'],
].map(([feature, command, coverage]) => ({ feature, command, coverage }));

const SERVICES = ['codex-auto-continue.service', 'codex-auto-continue.timer',
  'codex-five-hour-activation.service', 'codex-five-hour-activation.timer',
  'codex-turn-observer.service', 'codex-center.service',
  'codex-status-dev.service', 'codex-status-dev-window.service', 'codex-status-dev-tray.service'];

function serviceStatus(runner = spawnSync) {
  const result = runner('systemctl', ['--user', 'show', '--no-pager',
    '--property=Id,ActiveState,SubState,UnitFileState', ...SERVICES], {
    encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (result.error || result.status !== 0) return SERVICES.map(id => ({ id, state: 'unknown' }));
  const records = String(result.stdout).trim().split(/\n\s*\n/).map(block =>
    Object.fromEntries(block.split('\n').map(line => {
      const i = line.indexOf('=');
      return i < 0 ? [] : [line.slice(0, i), line.slice(i + 1)];
    }).filter(pair => pair.length === 2)));
  return SERVICES.map(id => {
    const row = records.find(r => r.Id === id);
    return { id, state: row?.ActiveState || 'unknown', subState: row?.SubState || null,
      unitFileState: row?.UnitFileState || null };
  });
}

module.exports = { CAPABILITIES, SERVICES, serviceStatus };
