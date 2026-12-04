# Task 2 Shared-State Board Implementation Plan

> **Execution:** Apply superpowers:executing-plans and test-driven-development. Implementation and local verification are complete.

**Goal.** Build a small team task board whose list, editor, summary, assignee view, and activity log stay consistent during user edits and simulated server updates.

**Architecture.** The mock server owns a versioned board in memory. React holds one confirmed snapshot, uses ordinary HTTP for mutations, and receives server snapshots over SSE. Derived views are calculated from tasks.

**Stack.** Node.js 24, TypeScript, Express, React, Vite, pnpm workspaces, and the existing Node test runner.

**Source.** Developer Home Assignment, Task 2 and applicable submission requirements.

## 1. Workspace and data contract

- [x] Add `apps/task-board` to the existing workspace. The root `pnpm start:board` command builds the Vite client and starts one Express process that serves both the static assets and the API at `127.0.0.1:5173`, with `PORT` configurable. Update the frozen lockfile and keep the existing root test, build, lint, format, and typecheck workflows.
- [x] Share TypeScript types inside the app. A task has an ID, a nonblank title of up to 120 characters after trimming, an assignee from a small seeded roster or `null` for Unassigned, a status (`todo`, `in-progress`, `done`), and a priority (`low`, `medium`, `high`). Generate IDs on the server. The quick-add form takes a title and optional assignee and creates a task with `todo` status and `medium` priority. Seed tasks across several statuses and assignees so all views are demonstrable.
- [x] Define one snapshot containing `instanceId`, `revision`, `tasks`, and the latest 30 activity entries, newest first. Each entry records the revision, action, actor (user or mock server), timestamp, and enough context to identify the task and the changes.

## 2. Server mutations and streaming

- [x] Write store tests first for add, patch, delete, per-field conflicts, and activity. Implement one synchronous mutation path shared by manual and simulated changes. A successful change updates the task, adds one activity entry, increments the revision, and publishes one snapshot. Empty or ineffective updates leave the revision and history unchanged. The simulator picks an existing task every few seconds and changes its status or priority to a different valid value. It skips an empty board.
- [x] Expose `POST /api/tasks`, `PATCH /api/tasks/:id`, and `DELETE /api/tasks/:id`. The client includes the last confirmed `instanceId` in the `X-Board-Instance` header. Reject a missing header with `400`, a previous server instance with `409 board_restarted`, and a missing task on the current instance with `404` and the current snapshot. Validate payload fields and values before modifying the board. Return the resulting snapshot for successful writes.
- [x] Use partial `PATCH` with `changes` and `expected` objects containing exactly the same editable fields. Compare only the supplied fields to their expected values. Apply the patch atomically if they all match. A mismatch returns `409` with the current snapshot and the conflicting field names, leaving the board and journal untouched. Independent field changes remain compatible. This detects changed values without discarding harmless edits to the same task.
- [x] Serve `GET /api/events` as an SSE stream. Send a complete initial `snapshot` event on every connection and an `update` event with a complete snapshot after each mutation. Register a single subscriber per connection and remove it when the response closes. Keep the simulator timer at server level and provide explicit cleanup for tests and shutdown.

## 3. React state and interactions

- [x] Test the pure board reducer and selectors before wiring the components. Keep the confirmed snapshot and selected task ID at the common parent. Render the list with title, assignee, status, and priority, the editor, the assignee groups, the activity log, and the summary with counts by both status and assignee. Derive these counts and groups from the task array on render. Use local state for editor draft fields, pending submission, and errors.
- [x] Route HTTP success and error snapshots and SSE updates through the same acceptance rule. Within an instance, apply only a strictly newer revision. Accept a different `instanceId` only from an initial snapshot on the active SSE connection. Even an equal or older initial snapshot from the same instance confirms that transport is ready. On a new instance, clear selection, draft, and the old instance's pending mutation state. On removal of the selected task, clear selection and draft. Keep the last confirmed view during a disconnect, show connection state, and wait for the next initial snapshot before enabling saves. On `board_restarted`, replace the EventSource and repeat that handshake. Close the EventSource on unmount or replacement and ignore callbacks from a superseded connection.
- [x] Let users add and delete tasks, change status in the list, edit the selected task, and change priority in the assignee view. Start with a small accessible layout and ordinary CSS. Use the shared save path everywhere. In the editor, render untouched fields from the latest snapshot and capture each changed field's original value when it is first edited. Use the confirmed value shown to the user for an inline control's expected value.
- [x] Allow one mutation at a time per tab and disable editor inputs and selection changes during its save. Scope drafts and errors to the instance and task. Drop dirty state for a field reverted to its original value. Clear the submitted draft on success for that request. On a same-instance conflict, apply the returned snapshot if it is newer, keep the draft, and offer an explicit reload from the latest task. An inline conflict shows the error and current value. For a deleted task, reconcile against the returned snapshot and clear the editor if it no longer exists. Scope response, error, and pending cleanup to the initiating request and instance so an old request cannot affect a new session. Surface ambiguous network errors and let the user inspect the confirmed state before retrying. Update all confirmed views together as soon as a successful response or newer SSE snapshot arrives.

## 4. Verification and delivery

- [x] Cover selector consistency after reassignment, older and duplicate snapshots, newer HTTP and SSE responses in either order, equal-revision reconnect readiness, delayed responses from the previous instance, selection invalidation, independent field edits, same-field conflict, no-op edits, and empty-board simulation.
- [x] Add an HTTP/SSE integration test with a controlled simulator tick. Verify an initial snapshot, a user mutation visible to two subscribers, a server mutation delivered without polling, and a fresh snapshot on reconnect. Check activity entries against accepted mutations. Stop the timer and close streams explicitly in test teardown.
- [x] Manually verify all five views in a browser and propagation between two tabs. Exercise add, edit, delete, background updates, and recovery after a mock-server restart. Run both workspaces' tests, builds, lint, format, and type checks. Verify frozen installation and each startup command from a clean clone.
- [x] Update the English root README and `DECISIONS.md` with startup, state ownership, derivation, conflict behavior, restart reset, verification, and known limitations. Extend the README's AI-assistance note to cover Task 2. Keep implementation and documentation in separate commits. Run an independent review of the implementation.

- [ ] Verify that the published repository link is accessible to the evaluator before submission.

**Time allocation.** Budget about 10 minutes for setup, 18 for the server, 22 for the board, and the remaining time for integration verification, review, and documentation. Prioritize working mandatory flows and reproducible startup. Persistence, authentication, optimistic rollback, generalized data stores, and Docker remain optional work outside this implementation.
