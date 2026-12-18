# Codex Status development center integration

## Runtime shape

The center is a dependency-free Node HTTP service that binds to `127.0.0.1` and
serves a static browser interface. A per-process token and same-origin check
guard GUI mutations. The installed systemd user unit is a template for an
explicitly started background service; the installer does not enable or start
it. The desktop entry starts it only when the user opens the center. The
service keeps running after the browser window closes.

The local state file is
`$XDG_DATA_HOME/codex-status/control-center/store.json` (default
`~/.local/share/codex-status/control-center/store.json`), mode `0600` in a
private directory. Mutations use a `flock`-backed exclusive lock, a fresh read,
schema validation, a temporary file, and atomic rename. The JSON schema has a
version and separate collections for projects, tasks, worktrees, reservations,
reviews, integrations, and deployments. An unsupported future schema fails
closed. No local state is stored in this source checkout.

## Read sources and confidence

- Desktop instance ownership is derived from the existing profile-aware process
  scanner. Unverified process ownership is displayed as unknown.
- Thread titles, working directories, branches, and timestamps are read from
  each local Codex database using SQLite read-only mode. No prompt, first user
  message, response preview, authentication field, or rollout transcript is
  loaded into the center.
- Turn activity comes from the existing rollout observer. The center starts a
  separate continuous observer for a registered instance only when that
  instance has no fresh heartbeat. A fresh heartbeat from the native status
  window is reused. Registry changes are detected by the background service.
- A local `thread_read_receipts` row may be detected, but its semantics and
  parity with the Desktop Activity view are unverified. The UI therefore says
  `unknown` for read state. Approval waits, user-input waits, and the current
  model/tool phase are also unknown when the observer cannot prove them.
- `git worktree list`, porcelain status, local ref ancestry, and optional `du`
  provide project/worktree facts. Git ancestry does not prove deployment or
  task completion. Disk size includes ignored files and reports its method and
  measurement time.

## Reservations and task lifecycle

Reservations are durable task-coordination records shared by CLI, service, and
GUI. Writers serialize on the same lock. One active reservation can own a
worktree or task. Repeating a reservation is idempotent only for a matching
task and known Codex thread. Reservations are never released by timeout,
heartbeat age, process state, thread status, or turn completion. Releasing a
reservation requires its exact ID and never marks the task done.

Reservations do not enforce write access at the filesystem or Git level. A
separate process can still change a reserved worktree. Codex remains the
worktree creation/resume/removal authority. The center never deletes a real
worktree; cleanup preview reports possible candidates with `safeToDelete=false`
and keeps process/thread/Quire review as explicit unknowns.

Task status and Codex turn status are separate. A task enters review only after
its reservation is released. Marking it done requires a pending review and the
explicit phrase `DONE <task-id>`. A failed, aborted, or completed Codex turn
does not update task state.

## Local commands

```bash
codex-center init
codex-center project add --id my-project --name "My project" --path /path/to/repository --dev-branch development --prod-branch main
codex-center task add --id issue-123 --project my-project --title "Implement change" --quire-id Q-123
codex-center worktree register --project my-project --path /path/to/worktree --task issue-123
codex-center worktree list
codex-center reserve WORKTREE_ID --task issue-123 --thread-id THREAD_ID --instance INSTANCE_ID
codex-center resume issue-123 --thread-id THREAD_ID --instance INSTANCE_ID
codex-center check-in RESERVATION_ID
codex-center release RESERVATION_ID --confirm RESERVATION_ID
codex-center cleanup-preview
```

`resume` reuses a registered worktree and returns its path, branch, linked
thread IDs, and reservation. It does not launch a new Codex turn. The `queue`
command and GUI use the same local dependency/priority rule.

For a source-checkout preview, run `node bin/codex-center serve --read-only
--no-observe --port 8766`. This serves a read-only UI without starting observer
processes. To exercise the background monitor in an isolated installation,
start the installed `codex-center.service` manually; it remains disabled by
default.

## Desktop opening and account actions

The center can start/focus a registered profile through existing
`codex-instance open` logic. Account switching routes through the existing
verified `codex-instance switch-key` path and requires an explicit user
confirmation in the GUI. No such action was run as part of this implementation.

Opening a specific thread is disabled in the GUI. The existing
`codex://threads/<thread-id>` deep link was verified for ordinary Desktop use,
but route selection across simultaneously running profiles has not been
verified. The App Server protocol is not used as a live Desktop-status source
because a separate App Server's access to loaded Desktop threads is also
unverified.

## Lifecycle hooks and Quire

No lifecycle hooks or global instructions were installed. The optional
`examples/codex-center-AGENTS.md` can be copied into a project selected by the
owner. Hook payload names and Desktop compatibility still need isolated
verification. A future hook may refresh a known reservation's
`lastConfirmedAt`, but must never release reservations automatically or mark a
task done from a turn-ended event.

The `QuireAdapter` interface has an in-memory simulation implementation. No
Quire credentials, connector, issue reads, or issue writes are configured. The
`quire-simulate` CLI accepts a local fixture and cannot call a remote service.
No automated Codex jobs, scheduled queue workers, merge, or deployment action
are implemented or enabled.
