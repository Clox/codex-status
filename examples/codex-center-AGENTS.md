# Codex Status coordination

Use only in a project explicitly enrolled by its owner.

- Identify the actual project and whether the work is read-only or writing.
- For writing, reuse the task's worktree or ask Desktop to create a dedicated worktree from the canonical development branch.
- Before editing, run `codex-status-dev cli coordinate --intent write --project PROJECT --task TASK --title TITLE --worktree WORKTREE --thread-id THREAD --instance INSTANCE`. Use the same task ID when resuming.
- For read-only work, use `coordinate --intent read` with the project and thread identity. Do not reserve a worktree.
- Stop and flag a reservation for review if ownership is uncertain. Release only after writing has stopped and the exact reservation ID is confirmed.
- A completed turn does not complete the task. Reservations do not enforce filesystem permissions.
