# Codex Status development center: progress

Updated: 2026-12-15

Branch: `codex/status-center`
Development worktree: `/home/oscar/.local/share/codex-status/instances/rosetta/codex-home/worktrees/status-center/codex-status`

This report is kept in the development branch so another Codex thread can resume
without repeating the initial inventory.

## Safety and starting point

- The original checkout at `/home/oscar/projects/codex-status` had existing
  edits in `bin/codex-account` and `test/codex-account-launcher-lock.test.js`.
  They were left untouched.
- Work is isolated in the dedicated worktree and branch above, created from
  commit `0963649`.
- No Codex databases, profiles, credentials, running Desktop processes, other
  worktrees, services, hooks, or ordinary installation files were changed.
  The only created Git worktree is this development worktree.
- Baseline Node regression suite before implementation: 465 passed, 1 skipped,
  0 failed.

## Prior research incorporated

`docs/codex-multi-account.md` records that Linux Mint/Cinnamon uses X11, the
status UI already has a GNOME Terminal launcher, desktop notifications, and an
X11 attention controller. It also documents an existing
`codex://threads/<id>` deep link and profile-aware `codex-instance open`
behavior. Routing a thread link to the intended profile among concurrently
running Desktop profiles still needs a controlled compatibility test.

The separate Matrik review is available at
`/home/oscar/projects/matrik/docs/granskning-worktrees-2026-12-15/RAPPORT.md`.
It recommends retaining Codex Desktop as the owner of its threads and managed
worktrees, adding a local Git overview, treating Codex SQLite as an internal
read-only metadata source, and keeping unknown thread/read status unknown until
its behavior is checked against Desktop. Git ancestry is only an integration
signal, not proof of task completion or deployment. No Matrik worktree was
approved for deletion or changed during this task.

The local `state_5.sqlite` schema has a `thread_read_receipts` table, but its
semantics and correspondence with Desktop have not been verified. The UI does
not present receipt-row presence as read/unread state.

## Architecture and implementation

The center uses a dependency-free Node service and static web UI bound only to
`127.0.0.1`. CLI, HTTP and GUI mutations share business logic and a private,
versioned JSON store. Store writes use the repository's `flock`-backed exclusive
lock, schema validation, private file modes, and atomic rename. Unsupported
future schema versions fail closed.

Codex databases are opened in SQLite read-only mode. The reader loads thread
metadata and receipt-row presence but never transcript text, first messages,
previews, or authentication fields. Turn state comes from existing rollout
observation. Worktrees are inventoried through Git read commands; the center
does not create or delete them. DEV/PROD ancestry and disk size include their
method and source, and missing refs remain unknown.

A reservation is durable coordination metadata shared by the GUI, CLI and
service. It does not prevent another process or Codex from writing to the same
files. No idle timeout releases a reservation. Quire has a local adapter
contract and in-memory simulation only. No Quire mutation, automated Codex job,
merge, deployment, or scheduled worker is enabled.

## Stage status

| Stage | Status |
|---|---|
| 1. Research | Completed from repository documentation and the separate Matrik worktree review. No unrelated worktree was changed. |
| 2. Practical checks | Partly verified. Read-only SQLite metadata access and local browser rendering were checked. Desktop read-state parity, App Server sharing, concurrent-profile thread routing, hooks, and continuous observation across several live profiles remain unverified to avoid disturbing existing work. |
| 3. Architecture | Implemented as one local service, shared library logic, local JSON store, CLI, SSE updates, and static interface. Optional install payloads are staged but not installed. |
| 4. GUI | Implemented with overview, instances, accounts/quotas, threads, projects, worktrees, tasks, queue, and settings. The local browser preview rendered and project/task navigation was checked with synthetic data. Chrome app mode launched with an isolated profile, but its native window was not exposed by the available computer-use surface, so its appearance is unverified. No system tray integration or center-specific desktop notifications were implemented. |
| 5. Threads/activity | Read-only metadata aggregation, observer-derived run state, search and status filters are implemented. Read/unread, pending approvals, and model/tool/user wait reasons remain unknown. Opening a thread is disabled until correct concurrent-profile routing is verified. |
| 6. Projects/worktrees | Project/task/thread links, atomic durable reservations, resume, check-in, manual review/release, separate integration/deployment records, local Git status/ancestry, disk measurement, and cleanup preview are implemented. Cleanup never marks a real worktree safe to delete. |
| 7. Orchestration/Quire | Local queue readiness, adapter interface, and fixture simulation are implemented. There is no remote Quire connector, automated Codex job, or scheduled worker. |

## Verification

- Full Node suite: 472 passed, 1 skipped, 0 failed (473 total).
- Targeted center and installer tests: 9 passed, 0 failed.
- Python account-manager integration: 7 isolated checks passed; no real
  credentials were changed.
- Shell syntax checks for the installer and launcher, JavaScript syntax checks,
  and `git diff --check` passed.
- GUI check: the local web UI rendered in the ChatGPT in-app browser against an
  isolated temporary HOME/XDG tree and synthetic project/task records.
  Navigation, visible data, and disabled read-only controls were checked. A
  form-field rendering issue found during the first check was fixed and verified
  in a restarted preview. A separate Chrome app-mode process launched with an
  isolated profile, but no native window surface was available to inspect; its
  appearance remains unverified. All temporary preview processes and files
  were stopped or removed.
- No service was installed, enabled, or started in the ordinary environment.
  No live Codex thread, account switch, remote Quire item, or existing worktree
  was mutated.

The tests do not establish parity with Desktop's read markers or App Server,
compatibility of lifecycle hooks in Desktop, or the correctness of multi-profile
deep-link routing. Those require a later isolated compatibility test.

## Safe source preview

From the development worktree, use the isolated HOME/XDG paths in the README's
“Local development center” section, then open `http://127.0.0.1:8766/`. This
starts read-only mode with observer processes disabled and keeps user metadata
paths and the persistent center store in a temporary directory. Ctrl+C stops
the preview server; the temporary directory can then be removed.

## Remaining work and decisions

- Before enabling thread-open actions, verify deep-link routing with two
  disposable Desktop profiles and no active user work.
- Verify receipt semantics against visible Desktop read markers, App Server
  access to already-loaded Desktop threads, and hook event/payload compatibility
  using isolated test profiles.
- Verify that the optional service reconciles all enabled instances and safely
  reuses fresh observer heartbeats. The service was intentionally not started
  in this run.
- Decide later whether a tray icon, attention notifications, or private network
  access is worth their extra integration and security surface.
- No decision is needed before trying the isolated read-only preview. Before a
  future install, review the staged desktop entry and systemd service; the
  installer does not enable or start the service.

## Git checkpoints

Implementation is on branch `codex/status-center` in the dedicated worktree
above. `153e6fd` (`Add local Codex development center`) contains the tested
service, business logic, CLI, GUI, installer payloads, and automated tests.
`de7d0de` (`Document development center architecture and status`) contains the
architecture notes, integration guidance, optional project instructions, and
this status report. This final report update is committed after those two
checkpoints.
