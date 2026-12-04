# Engineering Decisions

## Workspace and tooling

- Use pnpm workspaces with a single lockfile. Each application owns its runtime and dependencies.
- Pin Node.js 24.13.0 and pnpm 12.15.0. Use Node's native TypeScript execution, strict compiler checks, and a small ESLint and Prettier setup. The build also emits JavaScript.
- Use Express 5 for routing and JSON parsing, and Node's test runner and fetch for HTTP tests. Pass the clock, simulator, and ledger as ordinary dependencies. This keeps setup and review quick for two routes.
- TypeScript type stripping is stable on the pinned Node version. The built-in `node:sqlite` API is still marked active development and emits an experimental warning. We accept that API risk for an evaluation and avoid a separate database service or native package install.

## Task 1 — quota and evidence

- Charge at durable admission and keep the execution outcome separate. The wording assigns a credit to each accepted request. Refunds would require a different product rule and a reservation lifecycle.
- Count an indexed UTC-day range directly from the SQLite ledger. A write transaction serializes the count and insert. A materialized counter or rolling window adds complexity at this scale. Keep the limit in the evidence row so later configuration changes are explainable.
- Resolve the database setting as a filesystem path so SQLite's special connection strings cannot accidentally disable durable evidence.
- Return `429` for quota exhaustion and `503` for a ledger failure. After committing admission, a failed outcome update returns `503` with the accepted request ID. A pending row can mean the AI call is still running or its outcome was lost.
- Keep the simulator outcome write outside the admission transaction so simulated latency holds no write lock. Test a blocked admission commit separately from a blocked outcome write because the first must roll back the charge and the second must retain it.
- Add optional idempotency once the core metering tests pass. Retain keys per user and compare a digest of the prompt before counting quota. Store only the outcome because the successful response is constant. Clients without keys can spend another credit on retry.
- Use deterministic clocks, gated simulator callbacks, and real SQLite and HTTP tests. Runtime AI delay and failure are randomized for the demonstration.
- Validate UTF-8 bytes before parsing JSON so malformed bytes cannot turn into a valid replacement-character prompt, spend a credit, or replay an idempotency key. The API accepts JSON bodies encoded in UTF-8.

See [Task 1 Architecture Trade-offs](apps/metering/TRADE_OFFS.md) for alternative designs, correctness implications, and criteria for adopting them.

## Limits and deferred work

- The three-hour delivery budget and finite Codex usage put verified admission, billing evidence, and clean-clone startup first. Direct SQL, explicit dependency injection, and the local simulation kept the implementation and review small. A shared database, worker queue, and production recovery mechanisms would require additional implementation and fault testing.
- The local app trusts the path user ID, binds to loopback, and serves one process and local file. Authentication, shared storage across hosts, reconciliation of pending calls, audit export, and ledger retention are design topics for a deployed service.
- The ledger and idempotency keys remain in the database until removed by an operator. Avoid personal data in keys. A prompt digest is for equality checks and does not make easily guessed content confidential.
- Use the platform's process shutdown for the local exercise. The process releases database locks on exit. An interrupted admission that committed remains charged, with its outcome pending if the final write did not finish.

## Task 2 — shared task board

- Use a single confirmed React snapshot alongside a server-authoritative in-memory board. Derive views from the task array, and keep sparse editor drafts local. Adding a store or cache would give this small screen another state layer to reconcile.
- Serve the Vite build and API together. Use HTTP for writes and full SSE snapshots for server updates. A revision orders snapshots within a server instance. An initial SSE event establishes the instance and transport readiness after a reconnect.
- Compare original values only for patched fields. This preserves independent edits, makes same-field conflicts visible, and keeps unsuccessful writes atomic. ABA changes can pass that comparison. Reloading current values is explicit so a conflict does not erase the draft.
- Keep manual recovery for ambiguous task creation. Retrying a committed create after its response is lost can create a duplicate. The [Task 2 trade-offs](apps/task-board/TRADE_OFFS.md) describe stronger options and when to use them.
- Defer optimistic writes, persistence, authentication, and per-client SSE buffer management. Use the remaining delivery time for deterministic state tests, HTTP/SSE verification, and browser checks.

See [Task 2 architecture alternatives](apps/task-board/TRADE_OFFS.md) for the rationale and [edge-case verification](apps/task-board/EDGE_CASES.md) for verification evidence and limits.

## Optional delivery improvement — Docker

Keep the documented pnpm workflow as the primary startup path. After both assignments pass their clean-clone checks, consider Docker if the remaining time and Codex budget cover both packaging and verification. A container can give reviewers a pinned runtime without installing Node locally. It adds image builds, network configuration, and volume permissions to troubleshoot. Prefer the verified pnpm path alone if a second startup path would take time away from required work or cannot be tested.

If selected, use two minimal Dockerfiles, a root `compose.yaml` and `.dockerignore`, pinned Node and pnpm versions, and the frozen dependency lockfile. Run each application as a non-root user, make the bind address and ports configurable, and mount the Task 1 SQLite data directory in a named volume writable by that user. Verify individual and combined startup, both images, application routes, and persistence after recreating the metering container. Add README commands only after those checks pass.
