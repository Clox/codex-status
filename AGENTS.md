# Codex Status development coordination

This project participates in the Codex Status DEV coordination pilot.

- Identify the actual task and checkout. Read-only investigations do not need a reservation.
- Before editing, use `~/.local/share/codex-status-dev/bin/codex-status-dev cli coordinate` with explicit `--intent write --project codex-status-244c933ff5 --task TASK --title TITLE --worktree WORKTREE --thread-id THREAD --instance INSTANCE`. Use the observed thread and instance IDs. Discover the worktree ID in DEV or with its CLI. Set XDG paths from the DEV environment file if the current session has isolated XDG paths.
- Reuse the same task and checkout when resuming. Stop for review if ownership is ambiguous or the checkout is protected. Reservations coordinate cooperating agents and do not lock filesystem writes.
- Check in during work. Flag uncertain ownership for review. Release with the exact reservation ID only after writing has stopped. A completed turn does not complete the task.
- Keep canonical branches and the ordinary installation untouched. Do not remove worktrees or install global hooks.
