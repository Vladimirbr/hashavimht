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

```sh
curl http://127.0.0.1:3001/users/alice/usage

curl -i http://127.0.0.1:3001/users/alice/ai-requests \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: alice-demo-1' \
  -d '{"prompt":"Summarize our meeting"}'
```

Run the GET again after the POST. On a fresh user, `used` becomes 1 whether the simulator returned `200` or `502`. Repeat the same POST with the same key and prompt. A completed outcome is replayed with the same request ID and `used` stays at 1, even if the quota is exhausted. Use a fresh key for a new logical request.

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

## Scope

The implementation runs on loopback with one local SQLite file and trusts the user ID in the path. Authentication, shared storage across server instances, and reconciliation of unknown outcomes are design considerations for a deployed service. After an interruption, a charged request can remain pending.

See the [Task 1 design](apps/metering/DESIGN.md), [architecture trade-offs](apps/metering/TRADE_OFFS.md), and [engineering decisions](DECISIONS.md). Task 2 is pending.

## AI tooling

Codex helped review the assignment and architecture, draft the implementation and tests, and check the changes against the agreed plan. The repository documents the resulting decisions and verification steps so they can be reviewed and reproduced independently.
