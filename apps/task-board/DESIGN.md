# Task 2 Shared-State Board

## Architecture

One Express process serves the Vite-built React app, the task API, and an SSE stream on the same origin. The in-memory mock board owns the task array and the last 30 activity entries. It changes a random task's status or priority every four seconds and skips empty boards. Manual and simulated changes pass through the same board operations.

```text
User changes -> HTTP mutation -> board -> update task and activity in one step
Mock timer ---------------------> board -> publish full SSE snapshot
HTTP success and SSE snapshots ---------> React reducer -> five board views
```

The root reducer holds one confirmed snapshot and the selected task ID. The list, editor, summary, assignee view, and activity log read that snapshot. Status counts and assignee counts and groups are calculated from the task array, including an Unassigned group. The editor stores only unsaved fields and their original values. Clean fields track the confirmed snapshot, including while another field has a draft.

## Synchronization and conflicts

Every accepted change advances a revision once and writes one activity entry, identified by revision and task ID. No-ops, invalid requests, and conflicts leave the revision and activity unchanged. The browser can receive the same revision in both an HTTP response and SSE and applies it once. The server sends a complete initial snapshot to each new connection. An initial snapshot also marks transport as ready when the current view already holds that revision.

Only the active SSE connection can introduce a new server instance. The client includes its confirmed instance ID on mutations and scopes pending requests, drafts, and errors to that instance. An obsolete HTTP response cannot replace the new board or clear a new draft. On disconnect, the last confirmed board remains visible and writes wait for the next initial snapshot. An ambiguous write failure triggers a fresh snapshot and asks the user to check whether the change took effect before retrying. If the server committed a creation and the HTTP response was lost, manually submitting the draft again may create a duplicate. See [Task 2 trade-offs](TRADE_OFFS.md) for alternatives.

A partial patch compares the original values of the changed fields against current values. Concurrent edits to different fields combine. If any edited field differs, the whole patch returns `409` with the latest snapshot and the conflicting field names. The editor preserves the draft and offers to reload the latest values. A missing task returns `404` with a snapshot so an editor can close when another client deletes the task. The value comparison cannot detect an ABA edit where a field changes from A to B and back to A. Per-field version counters could detect that history if it mattered.

## Scope and verification

The board and recent feed reset on restart. The service runs on loopback with one in-memory board and keeps the last 30 activity entries.

See [trade-offs](TRADE_OFFS.md) for alternatives and scaling criteria. See [edge cases](EDGE_CASES.md) for the handling, automated and browser evidence, known limitations, and regressions added after adversarial review. The [root README](../../README.md) provides startup and verification commands.
