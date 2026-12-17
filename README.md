# Tenki

Tenki är utvecklingsplattformens produktnamn. De tekniska namnen och sökvägarna `codex-status` behålls för kompatibilitet. Se [startguiden](docs/tenki-start.md) och [överlämningen](docs/tenki-development-handoff.md).

Machine-local account status, switching, quota observation, and conservative
continuation controls for Codex Desktop on Linux. This repository contains code,
systemd unit templates, and tests. It does not contain credentials, account
registries, Codex sessions, databases, journals, or user preferences.

## Layout

- `bin/`: status UI, account commands, usage/reset helpers, observer, AUTO
  controller, continuation, Desktop accessibility and restore helpers.
- `lib/`: account ranking, ownership, quota and continuation state machines,
  process classification, and protocol helpers.
- `systemd/`: user units for the turn observer, AUTO timer/controller, and
  five-hour activation worker.
- `test/`: Node unit/regression tests and an isolated account-manager integration
  test using synthetic credentials.
- `docs/codex-multi-account.md`: detailed behavior and fresh setup instructions.
- `web/codex-center/`: the local development-center interface.

## Dependencies

The tested workstation used Node.js 22.21.1, Python 3 with GTK 3 and `pyatspi`,
GNOME Terminal, `systemd --user`, the ChatGPT Desktop bundled Codex binary, and
the external npm package [`@loongphy/codex-auth`](https://github.com/Loongphy/codex-auth)
version **0.2.10**. The package is installed globally, not vendored or a
submodule. Read its current upstream README and inspect the installed Codex and
Desktop versions before a fresh installation. Its account switch command is a
dependency; this repository owns the status, observer, and continuation logic.

## Installation and verification

On an existing installation, inspect without changing anything:

```bash
./install.sh --verify
```

The default `./install.sh` operation is also read-only verification. It compares
tracked `bin/`, `lib/`, `systemd/`, and center web payloads to their installed
counterparts and checks the center's desktop entry. A nonzero exit means at
least one file differs. It does not inspect or print credentials.

When an update is deliberately wanted, `./install.sh --update` atomically
replaces only differing payload files and backs up previous versions under
`~/.local/state/codex-auth-setup-backups`. It does not change `accounts.conf`,
preferences, journals, `~/.codex`, systemd enabled/active states, or a running
status window. Review changed unit files and reload systemd separately if
needed. `~/.local/bin/codex-usage-resets` is a legacy local file outside this
repository; the installer leaves it alone.

For a **new** machine with no `accounts.conf`, follow
[the fresh setup guide](docs/codex-multi-account.md) and invoke
`./install.sh --fresh` explicitly. That path installs units but does not enable
or start them. In particular, it does not start AUTO. Never use `--fresh` to
upgrade an existing installation.

Run the non-live tests with:

```bash
env -u CODEX_STATUS_ISOLATED node --test test/*.test.js
python3 test/codex-account-manager.integration.py
```

The status launcher tests must control `CODEX_STATUS_ISOLATED` themselves; unset
an inherited value when running the suite from inside the live status window.

## Runtime and safety boundaries

### Desktop instances (manual management)

`codex-instance list` shows the discovered primary instance (`default`, initially
named Spadrig) even before an instance registry exists. Its paths remain
`~/.codex`, `~/.config/Codex`, `~/.config/codex-account-switcher`, and
`~/.cache/codex-account-switcher`. The first registry change writes
`~/.config/codex-status/instances.json`; it does not move legacy files.

`codex-instance create rosetta Rosetta` creates empty, private directories for
Codex data and the Desktop profile under
`~/.local/share/codex-status/instances/rosetta`, plus separate status config
and runtime directories under `~/.config/codex-status/instances/rosetta` and
`~/.cache/codex-status/instances/rosetta`. The runtime directory reserves its
own status window lock, state and journal namespace. `codex-instance start
rosetta` launches the installed Desktop binary with explicit `CODEX_HOME`,
`CODEX_ELECTRON_USER_DATA_PATH` and `--user-data-dir` in a transient user
systemd unit. Codex data and the Desktop profile are isolated per instance;
the user's normal XDG config, cache, and data directories are passed through to
launched terminals and tools. This keeps unrelated project caches and app data
out of the instance's Codex storage. `codex-instance stop rosetta` signals only
a root verified by profile path, Codex home, PID and process start identity. It
verifies that the instance's helper processes have exited before reporting
success. `I` in the
status window opens the interactive instance manager. The instance list in the
status window shows Desktop running state.

Use `codex-instance rename rosetta "New name"`, `enable`, `disable`, `stop`,
and `delete rosetta --confirm "DELETE rosetta"` for management. Delete refuses
the primary instance, a running instance, or a launch whose outcome has not
been verified. A launch marker can be cleared with `clear-stale-launch` only
after systemd confirms its unit is inactive. Delete removes only the named
instance's derived directories. It never deletes shared accounts or primary
data.

The first status launch, account-management action, or explicit
`codex-instance pool-migrate` creates a shared account pool under
`~/.config/codex-status/account-pool` and
`~/.local/share/codex-status/account-pool`. It copies the default account
snapshots byte-for-byte without changing default auth, registry, threads or
rollouts. The pool has account identities, metadata and monotonic credential
generations; it has no global active account. Each instance keeps its own
`CODEX_HOME/auth.json` and active account in its local codex-auth registry.

In the status window, press `1`–`9` to select an instance, then `1`–`9` to
select an account; Esc or X cancels. `codex-instance switch-key rosetta
<base64url-account-key>` and the instance manager's Change account action use
the same import → switch → verify path. A secondary instance starts with no
auth and no copied default session. An account already active in another
instance is blocked with that instance's name. Operations use a global
assignment lock and a robust per-account lock. A local credential that differs
from the pool is held back from another instance until repair or a future
verified refresh handoff updates the pool. Auth repair updates the pool only
after server verification and increments the generation; older provisioned
copies are marked for reprovisioning rather than changed silently.
The account table reports authentication for the pool's latest snapshot.
The instance list distinguishes a copy proven older than the pool from an
active credential changed locally after provisioning. `[R]` can repair an
account while it is active in an instance.
When a healthy turn observer reports a running turn for the instance's active
account, a spinner appears after `running` on that instance and after `OK` in
the account status cell. The spinner animates locally in the status window;
stale observations, mismatched account identities, and stopped or unverified
Desktop instances do not trigger it.
The `ACTION REQUIRED` section lists repairs and manual continuation decisions.
Technical warnings and resolved events appear under `[D] Diagnostics`; the
main view shows their count. Press `[D]` again to return. AUTO still reports its
current RUNNING, WAIT, or BLOCKED state independently of that problem list.
The repair leaves that instance's live auth untouched. Use `[I]` → `[P]`
only when the instance is shown as behind the pool. Use `[I]` → `[R]` or
`codex-instance reconcile-credentials ID` to verify changed active auth against
the server and publish it as a new pool generation. Identity, server, and
concurrent update checks must pass before publication. When active auth differs
from its local account snapshot, reconciliation publishes the verified active
auth and reports that the local snapshot still differs. A running instance is restarted only
when its own turn observer verifies that no turns are active. The status window's
secondary quota scans do not certify active-turn safety for credential
application. A running secondary instance must still be stopped explicitly
before applying; the command never stops it on an unverified turn state.
Default Apply credentials keeps the existing configured home (`~/.codex`).
Ownership verification accepts the default app-server's own `HOME/.codex` when
`CODEX_HOME` is absent, compares canonical paths, and rejects conflicting homes.
Default manual switches import and verify the target pool generation under the
assignment/account locks; stale current credentials need not be applied first.
Auth files and generation metadata are restored if verification fails before launch.
If the selected account is already active in another instance, the status
window offers `[W]` to swap the two active accounts. The instance manager also
offers `[W] Swap accounts`, and `codex-instance swap default rosetta` provides
the same operation from the command line. Both homes and active credentials
must verify, and both running instances must have a healthy turn observer with
no active turns. The swap stops both Desktops before changing either account,
verifies both results, and restarts the instances only after both accounts have
changed. A locally refreshed credential is server-verified before transfer and
published to the pool under both account locks. A failure before verification
restores both homes. The operation never assigns one account to two running
instances.

While the status window is open, it scans each secondary instance's own rollouts
every five seconds and records verified quota exhaustion under that instance's
runtime state. It does not start another Desktop or increase server polling.
Secondary instances still do not have independent status collectors or
AUTO/HEADLESS schedulers. The existing account and AUTO flows belong to
`default`; HEADLESS refuses to stop another Desktop instance. The existing
systemd timer and observer units remain unchanged.

The turn observer stores lightweight offsets for rollout files so it can detect
newly appended turns without rescanning their history. It drops a checkpoint
when its source rollout has been removed. Terminal-turn history, unreferenced
display snapshots, and diagnostic histories have fixed entry limits; Codex
rollout files and project worktrees remain owned by Codex and their projects.

Installed programs load sibling libraries from `~/.local/lib`. They do not load
source files from this checkout. Configuration lives in
`~/.config/codex-account-switcher`; observer, usage, AUTO, retry and continuation
state lives in `~/.cache/codex-account-switcher`; account credentials and thread
history remain in the shared `CODEX_HOME` (normally `~/.codex`). None of those
paths should be copied into Git.

The observer classifies exact interrupted `(threadId, failedTurnId)` pairs.
`OFF` and `HEADLESS` select one continuation owner per pair. AUTO
checks quota and account identity, uses a shared operation lock, and persists
retry barriers. HEADLESS additionally checks local thread availability and
requires verified App Server exclusivity before its controller or commit. A
manual account switch cannot silently take ownership of a HEADLESS candidate.

Extraction from Spadrig preserved the path-relevant commit history in this
repository. The installed runtime and its private state are independent of
either source checkout.

## Local development center

The development center is a separate local web app backed by the same business
logic as the `codex-center` CLI. It shows registered Desktop profiles, cached
quota state, locally observed thread activity, project Git worktrees, tasks, and
shared reservations. The HTTP server binds only to `127.0.0.1`; it does not use
an AI model or call Quire. See
[the integration notes](docs/codex-center-integration.md) and
[the implementation status report](docs/development-center-status.md).

Read/unread state, pending approvals, and model/tool wait state remain unknown
until they can be verified against Desktop. Opening a specific thread is
disabled because concurrent-profile deep-link routing still needs verification.
Profile activation and account switching use the existing instance commands;
switching requires an explicit user action.

Preview the source version with isolated, empty profile paths, without writing
the normal project/task store or starting observers:

```bash
preview_dir=$(mktemp -d /tmp/codex-center-preview.XXXXXX)
mkdir -p "$preview_dir"/{home,codex,config,cache,data}
HOME="$preview_dir/home" \
CODEX_HOME="$preview_dir/codex" \
XDG_CONFIG_HOME="$preview_dir/config" \
XDG_CACHE_HOME="$preview_dir/cache" \
XDG_DATA_HOME="$preview_dir/data" \
CODEX_CENTER_STORE="$preview_dir/store.json" \
  node bin/codex-center serve --read-only --no-observe --port 8766
```

Then open `http://127.0.0.1:8766/` in a browser. For a standalone Chromium
window, run `google-chrome --app=http://127.0.0.1:8766/`. Keep the server
terminal open while using the preview. All controls are disabled in this mode.
Stop the server with Ctrl+C, then remove the temporary directory when you no
longer need it.

After a future deliberate `./install.sh --update`, the installer will place a
`Tenki Center` desktop entry and an optional `codex-center.service`
template. The unit is installed disabled and stopped. Opening the desktop entry
starts the background service and a browser app window; closing the window leaves
the service running. No installation or service activation has been performed
as part of this development work.

The durable task register defaults to
`~/.local/share/codex-status/control-center/store.json`, with private directory
and file permissions. Project and task records are separate from thread/run
status. Reservations are atomic between local center clients, but they do not
technically prevent another process from editing a worktree. Reservations are
never freed by an idle timer. Cleanup only offers a manual-review preview;
deletion is not implemented.

## Windows status window (account and quota view)

The first Windows entry point is a native console status window. It reads the
Windows Codex home at `%USERPROFILE%\.codex` (or `CODEX_HOME`), displays the
current account and verified five-hour/weekly usage, and can switch between
accounts when a `codex-auth` registry with multiple accounts is available. The
Windows view reuses this repository's account ranking and quota-cache logic.
It does not install or modify the Codex profile when it starts.

Requirements: Windows, Node.js 22 or newer, and network access to refresh
quota. To open the status window, run
`powershell -ExecutionPolicy Bypass -File .\windows\Start-CodexStatus.ps1`
from this checkout. The launcher opens a separate console window. Press `A`
to add an account through the Codex login flow, `R` to refresh quotas, and
`Q` to close. To switch an instance's account, press its number in the
`INSTANCES` list, then the target account's number in `ACCOUNTS`. Press `O` to
open or focus the selected instance, or `Esc` to cancel the selection.

To add **Tenki** to the current user's Start Menu, run
`powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\Install-CodexStatusShortcut.ps1`.
Then press Win and search for `Tenki`. Rerun the installer if this
checkout is moved to another folder.

The Codex App must be restarted after a successful account switch for the new
account to take effect. Install the upstream account helper before switching:

```powershell
npm install -g @loongphy/codex-auth
```

On a profile that has not used `codex-auth` before, run `codex-auth list` once
to register its current account. Add further accounts with `A` in the status
window or by running `codex-auth login`.

The Windows status window can also create a separate Codex Desktop profile.
Press `N`, enter a name, and choose one of the locally saved account snapshots;
the new window starts with its own `CODEX_HOME` and Electron profile. Press
`I` to start an existing instance. The `INSTANCES` section reports which
profiles are saved even when their windows are stopped after a reboot.
Windows instance metadata and profiles live under
`%USERPROFILE%\.codex-status\windows`; older AppData installations are copied
there automatically, retaining their original files as backups. This avoids
MSIX AppData virtualization hiding instances between different launch methods.
The section also reports which
profiles are currently running. A separate instance can also sign into a
different account from its own Codex window; that does not change the default
profile's selected account. These Windows controls do not include the Linux
desktop automation, systemd timers, or AUTO/HEADLESS continuation.
