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

## Trade-offs and limits

- A task array and a lifted reducer fit five panels on one screen. Normalized state, Context, or Zustand would help with larger data sets or deeper consumers. A query cache and a state library add coordination that this board does not need.
- SSE pushes background changes without a polling interval. WebSocket provides a bidirectional channel, while this app already sends writes over HTTP. Full snapshots simplify ordering and reconnect recovery at the cost of sending the board and recent feed after each change.
- Confirmed updates keep all five views consistent through failures. Optimistic changes could improve perceived latency on slow networks and would need an additional rollback and reconciliation policy.
- The board and feed reset on restart. Slow SSE consumers have no per-client buffer cap. The recent-activity cap limits the feed portion of each snapshot. Sustained production traffic would call for per-client backpressure management and fit-for-purpose persistence and access control.

## Verification

The Node tests cover atomic mutations, per-field conflicts, activity identity and history size, empty-board simulation, selection invalidation, derived data, dirty fields, snapshot ordering, and two-client HTTP/SSE synchronization.

The adversarial review found two edge cases and added regressions for both.

- A delayed editor conflict could fall back to a global alert after SSE removed its task. Error presentation now distinguishes board, inline, and editor scope. The state regression delivers the deletion before the older conflict and checks that no alert appears for the removed task.
- The JSON parser replaced malformed UTF-8 with the Unicode replacement character and could store the altered title. Strict decoding checks the raw UTF-8 bytes before parsing. The HTTP regression checks that malformed POST and PATCH requests return `400` with tasks, revision, and activity unchanged.

The browser check exercised all five panels, cross-tab propagation, dirty and untouched fields during a server update, conflicts in both the editor and list, remote deletion, and a write whose response was lost after commit. It also checked a reconnect at the same revision and a delayed old-instance response arriving after restart. A React development run confirmed that Strict Mode's setup, cleanup, and setup cycle left one live EventSource. See the root README for startup and workspace checks.
