# Developer Home Assignment

## Task 1 — AI Usage Metering and Quota

The API meters one credit per accepted request against a configurable per-user UTC daily quota. Before calling the simulator, a single SQLite transaction checks the quota and records the request ID, user ID, admission time, and active quota limit. The simulator's outcome is recorded separately.

Requires Node.js **24.13.0** (see `.nvmrc`) and pnpm **12.15.0**. The bundled SQLite API prints an expected experimental warning on this Node version.

Install dependencies once from the repository root.

```sh
pnpm install --frozen-lockfile
```

Start the service with one command.

```sh
pnpm start:metering
```

The API listens at `http://127.0.0.1:3001` and creates `apps/metering/data/usage.sqlite` automatically. Defaults are five credits per user per UTC day. To override them, set `PORT`, `DAILY_QUOTA`, or `DATABASE_PATH` in the environment or copy `apps/metering/.env.example` to `apps/metering/.env`. Relative database paths resolve from `apps/metering`.

`DAILY_QUOTA` must be a positive integer.

### Request and response example

Check the balance for a fresh user.

```sh
curl -sS http://127.0.0.1:3001/users/alice/usage
```

```json
{
  "limit": 5,
  "used": 0,
  "remaining": 5,
  "resetsAt": "2026-12-05T00:00:00.000Z"
}
```

Send a request to the simulator.

```sh
curl -i http://127.0.0.1:3001/users/alice/ai-requests \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: alice-demo-1' \
  -d '{"prompt":"Summarize our meeting"}'
```

An example `200 OK` response body follows. The simulator sometimes returns `502 ai_failed` with the charged request ID instead.

```json
{
  "requestId": "388d464b-54b5-44de-96a7-5f02cc99940c",
  "answer": "Simulated AI response"
}
```

Run the GET again. With either simulator outcome, it now returns `used: 1` and `remaining: 4`. Repeat the same POST with the same key and prompt to get the same outcome and request ID without spending another credit. Use a fresh key for each new logical request. After five admissions at the default limit, a POST with a new key returns `429 Too Many Requests`, a `Retry-After` header, and a body like this:

```json
{
  "error": "quota_exceeded",
  "limit": 5,
  "used": 5,
  "remaining": 0,
  "resetsAt": "2026-12-05T00:00:00.000Z"
}
```

The reset timestamp follows the current UTC quota window.

## HTTP behavior

| Response                  | Meaning                                                                                                                                                                                   |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `200`                     | GET returns `limit`, `used`, `remaining`, and the next UTC reset in `resetsAt`. A successful POST returns `requestId` and the simulated answer.                                           |
| `400` / `413` / `415`     | Invalid route parameters, prompt, key, or JSON return `400`. A body over 32 KB returns `413`. Another declared charset returns `415 unsupported_charset`. These checks precede admission. |
| `409`                     | `idempotency_conflict` means the key belongs to a different prompt for that user. `request_unresolved` means an existing charge has no recorded outcome yet.                              |
| `429 quota_exceeded`      | The current quota is exhausted. The response includes current usage and `Retry-After`.                                                                                                    |
| `502 ai_failed`           | The simulator failed after admission. The response includes the charged `requestId`.                                                                                                      |
| `503 storage_unavailable` | The ledger operation failed. A failed admission prevents the AI call. If recording the outcome fails after admission, the response includes the charged `requestId`.                      |

Send JSON encoded as UTF-8. Prompts must be well-formed Unicode, contain a non-whitespace character, and fit within 4,000 UTF-16 code units. User IDs accept 1–64 ASCII letters, digits, underscores, or hyphens. The optional `Idempotency-Key` accepts 1–128 ASCII letters, digits, periods, underscores, colons, or hyphens and is scoped to the user.

## Verification

```sh
pnpm test
pnpm build
pnpm typecheck
pnpm lint
pnpm format:check
```

`pnpm format` applies Prettier. The automated tests use a temporary database and live loopback HTTP. They cover quota and midnight reset, overlapping requests, idempotency after success or failure, write locks, rollback after a blocked commit, failed outcome writes, persistence, and request validation.

Clean-clone verification exercised both endpoints and checked the ledger after process exit. Additional local probes covered concurrent readers and writers, retries across midnight, disconnects, interrupted processes, and restarts with a changed quota.

## Task 1 scope

The implementation runs on loopback with one local SQLite file and trusts the user ID in the path. Authentication, shared storage across server instances, and reconciliation of unknown outcomes are design considerations for a deployed service. After an interruption, a charged request can remain pending.

See the [Task 1 design](apps/metering/DESIGN.md), [architecture trade-offs](apps/metering/TRADE_OFFS.md), and [engineering decisions](DECISIONS.md).

## Task 2 — Shared-State Web Application

After the same one-time `pnpm install --frozen-lockfile`, run this from the repository root:

```sh
pnpm start:board
```

Open `http://127.0.0.1:5173`. The command builds the React client and serves it with the mock API from one process. Set `PORT` in the environment to use a different port. The board can run alongside the metering API.

1. Add a task, then change its status in the list, its assignee in the editor, and its priority in the assignee view. Watch the summary, assignee groups, and activity log reflect the same confirmed task.
2. Open the board in a second tab. New edits and mock-server updates propagate to both tabs over SSE. Mock updates appear in the activity log every few seconds while tasks remain.
3. Select a task in one tab and delete it in the other. The first tab closes the editor. Restarting the mock server restores the seeded board and resets the activity log.

### HTTP and SSE example

Send JSON as UTF-8. The API returns `415 unsupported_charset` for an unsupported charset and `400` for malformed UTF-8 or ill-formed title text.

Open the event stream in one terminal and leave it running.

```sh
curl -NsS http://127.0.0.1:5173/api/events
```

The server sends an initial `snapshot` event. The examples below show selected fields. Full HTTP and SSE payloads include all tasks and the recent activity feed.

```text
event: snapshot
data: {"instanceId":"7691ae5c-f35f-4990-9230-800546d4b242","revision":0}
```

In a second terminal, replace `COPY_INSTANCE_ID_FROM_STREAM` with the `instanceId` from your stream and run:

```sh
board_instance='COPY_INSTANCE_ID_FROM_STREAM'
curl -i http://127.0.0.1:5173/api/tasks \
  -H 'Content-Type: application/json' \
  -H "X-Board-Instance: $board_instance" \
  -d '{"title":"Confirm release sign-off","assignee":null}'
```

The `201 Created` response includes the new task and its board revision.

```json
{
  "instanceId": "7691ae5c-f35f-4990-9230-800546d4b242",
  "revision": 1,
  "tasks": [
    {
      "id": "4bf4a7f7-ea60-414f-9dfc-25d3e05c8c4c",
      "title": "Confirm release sign-off",
      "assignee": null,
      "status": "todo",
      "priority": "medium"
    }
  ]
}
```

In the first terminal, the `update` event for that creation carries the same revision as the HTTP response. There may also be updates from the mock timer, so match by revision.

```text
event: update
data: {"instanceId":"7691ae5c-f35f-4990-9230-800546d4b242","revision":1}
```

React owns one confirmed snapshot in a reducer at the shared parent. This gives all five views the same confirmed data and makes snapshot ordering easy to test. Counts and groups are derived from its tasks, and the editor keeps a local sparse draft. A write compares the original values of only the edited fields. On a conflict, the editor keeps the draft and offers to reload the latest values. The root verification commands above cover both applications.

See the [Task 2 design](apps/task-board/DESIGN.md), [architecture trade-offs](apps/task-board/TRADE_OFFS.md), and [edge cases and verification](apps/task-board/EDGE_CASES.md).

## AI tooling

Codex helped review the assignment and architecture, draft the implementations and tests, and check the changes against the agreed plans. Independent reviews and local verification covered quota and billing evidence in Task 1 and shared-state and SSE behavior in Task 2. The repository records the resulting decisions and verification steps.
