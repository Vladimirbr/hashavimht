# Developer Home Assignment

## Task 1 — AI Usage Metering and Quota

Requires Node.js **24.13.0** (see `.nvmrc`) and pnpm **12.15.0**. The bundled SQLite API prints an expected experimental warning on this Node version.

```sh
pnpm install --frozen-lockfile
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

The usage endpoint returns `limit`, `used`, `remaining`, and `resetsAt`. Each admitted request spends one credit. The simulator introduces a random delay and can return `502 ai_failed` after admission. Exhausted quota returns `429 quota_exceeded` with `Retry-After`. An unavailable or busy database returns `503 storage_unavailable`. If an outcome write fails after admission, the response carries the charged request ID.

The optional idempotency key is scoped to a user. A repeat with the same key and prompt returns the original outcome, even if the quota is exhausted. A conflicting prompt or an attempt whose outcome is still unknown returns `409`. Use a fresh key for each new logical request. JSON request bodies use UTF-8. Malformed UTF-8 returns `400 invalid_json` and other declared charsets return `415 unsupported_charset`. Prompts must be well-formed Unicode and contain at least one non-whitespace character, with a limit of 4,000 UTF-16 code units. User IDs accept letters, digits, underscores, and hyphens.

## Verification

```sh
pnpm test
pnpm build
pnpm typecheck
pnpm lint
pnpm format:check
```

`pnpm format` applies Prettier. The tests use a temporary database and live loopback HTTP. The application has no authentication and uses a single local SQLite file. A process interruption can leave a charged request with an unknown outcome.

See the [Task 1 design](apps/metering/DESIGN.md) and [engineering decisions](DECISIONS.md). Task 2 is pending.

## AI tooling

Codex helped review the assignment and architecture, draft the implementation and tests, and check the changes against the agreed plan. The repository documents the resulting decisions and verification steps so they can be reviewed and reproduced independently.
