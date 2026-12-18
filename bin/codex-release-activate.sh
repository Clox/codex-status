#!/usr/bin/env bash
set -euo pipefail
base=${1:?Base required}
selection=${2:-staged}
if [[ ${3:-} != locked ]]; then
  exec flock -n "$base/activation.lock" /bin/bash "$0" "$base" "$selection" locked
fi
if [[ $selection == rollback ]]; then
  staged=$(readlink -f "$base/previous" || true)
  [[ $staged == "$base"/releases/release.* && -x $staged/launcher ]] || {
    echo 'Ingen giltig återställningsversion.' >&2; exit 1;
  }
  if [[ -f $staged/prepared.json ]]; then
    node "$base/current/bin/codex-client-release.js" verify "$base" "${staged##*/}" >/dev/null
  fi
elif [[ $selection == staged ]]; then
  staged=$(readlink -f "$base/staged" || true)
else
  node "$base/current/bin/codex-client-release.js" verify "$base" "$selection" >/dev/null
  staged="$base/releases/$selection"
fi
[[ $(dirname -- "$staged") == "$base/releases" && ${staged##*/} =~ ^release\.[A-Za-z0-9]+$ && -x $staged/launcher && -f $staged/commit ]] || {
  echo 'Ingen giltig förberedd release.' >&2; exit 1;
}
current=$(readlink -f "$base/current" || true)
[[ $staged != "$current" ]] || { echo 'Versionen är redan aktiv.'; exit 0; }
guard="$current/bin/codex-client-maintenance.js"
locked=0
unlock() {
  if (( locked )); then node "$guard" "$base" maintenance-unlock >/dev/null 2>&1 || true; fi
}
trap unlock EXIT
if systemctl --user is-active --quiet codex-status-dev-client.service; then
  [[ -f $guard ]] || { echo 'Aktiv klient saknar underhållslås.' >&2; exit 1; }
  node "$guard" "$base" maintenance-lock
  locked=1
fi
if [[ $selection != staged && $selection != rollback ]]; then
  node "$current/bin/codex-client-release.js" verify "$base" "$selection" >/dev/null
elif [[ $selection == rollback && -f $staged/prepared.json ]]; then
  node "$current/bin/codex-client-release.js" verify "$base" "${staged##*/}" >/dev/null
fi
systemctl --user stop codex-status-dev-mobile.service codex-status-dev-tray.service codex-status-dev-window.service codex-status-dev.service codex-status-dev-client.service 2>/dev/null || true
if systemctl --user is-active --quiet codex-status-dev-notifier.service; then
  systemctl --user stop codex-status-dev-notifier.service
fi
if systemctl --user is-active --quiet codex-status-dev-client.service; then
  echo 'Klienttjänsten kunde inte stoppas.' >&2; exit 1
fi
locked=0
mkdir -p "$base/bin"
install -m 0755 "$staged/launcher" "$base/bin/.launcher-next"
if [[ -n $current && -d $current ]]; then ln -sfn "$current" "$base/previous"; fi
ln -s "$staged" "$base/.current.$$"
mv -Tf "$base/.current.$$" "$base/current"
mv -Tf "$base/bin/.launcher-next" "$base/bin/codex-status-dev"
echo 'DEV aktiverad.'
