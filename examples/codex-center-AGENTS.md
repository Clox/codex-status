# Optional project instructions for Codex Status coordination

Copy and adapt this file only inside a project that you explicitly choose to
connect. It is not installed into any Codex profile by the Codex Status
installer.

- Use one dedicated Git worktree for each independent writing task. Codex
  Desktop remains the owner of creating, reopening, and removing its managed
  worktrees.
- Register an existing project and worktree before reserving it. Use the same
  task ID when continuing the same development task.
- Reserve before editing. A reservation is shared coordination metadata; it is
  not a filesystem write lock and does not stop another process from editing
  the files.
- Record the Codex thread ID when it is available. The project attached to a
  thread can differ from the project where that thread was originally created.
- A finished Codex turn does not mean the development task is complete. Keep
  the task in progress until the result is reviewed explicitly.
- Check in or flag a reservation for review when ownership or activity is
  uncertain. Never infer that a reservation is free from an old heartbeat or
  a stopped Desktop process.
- Release a reservation only after the owner has stopped writing and the exact
  reservation ID has been confirmed. Releasing it does not mark its task done.
- Do not delete worktrees, start Codex jobs, alter Quire issues, merge changes,
  or deploy from this guidance.

Typical local commands after project/worktree setup:

```bash
codex-center task add --id issue-123 --project my-project --title "Implement the change"
codex-center worktree register --project my-project --path /path/to/worktree --task issue-123
codex-center reserve WORKTREE_ID --task issue-123 --thread-id THREAD_ID --instance INSTANCE_ID
codex-center check-in RESERVATION_ID
codex-center review RESERVATION_ID --reason "Owner or activity needs review"
codex-center release RESERVATION_ID --confirm RESERVATION_ID
```
