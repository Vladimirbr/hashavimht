# AI Usage Metering and Quota

## 1. Scope and request flow

The service meters requests to an AI application. Each accepted request uses one credit. A durable record supports usage lookups, billing, and dispute investigation. The local implementation uses an Express API, one SQLite file, and a simulator that waits briefly and occasionally fails. A user ID is supplied in the path for the exercise. A deployed service would derive it from authenticated identity.

```text
Client -> HTTP validation -> SQLite admission transaction
                            -> existing key: replay outcome or return 409
                            -> new request: check the quota
                               -> 429 if quota is exhausted
                               -> 503 if the admission write cannot commit
                               -> commit one usage record -> simulated AI call
                                  -> record outcome -> 200 or 502
                                  -> outcome write fails -> 503 with request ID

Client -> usage endpoint -> count records in the current UTC window
```

Admission is the billing event. Invalid requests and quota rejections consume no credit. A callback error, timeout after admission, client disconnect, or process exit after commit leaves the credit spent. The execution outcome is separate evidence. Charging only for completed responses would be a different business policy. It would require a reservation lifecycle, a release policy, and a definition of what counts as success when the client or provider loses the connection.

## 2. Evidence and quota

The `usage` table contains a generated request ID, a user ID, the admission timestamp in UTC epoch milliseconds, the quota configured at admission, and the execution status. The request ID is the primary key and is returned after admission. Required fields, a positive limit constraint, and a status constraint guard the record. Admission fields are immutable through the application. The status moves once from `pending` to `succeeded` or `failed`. A row still pending after a restart is an accepted attempt whose final outcome is unknown. It remains available for investigation.

The index on `(user_id, accepted_at)` serves the range count. The ledger is the source for both quota decisions and usage reads. Each query uses the half-open range from midnight UTC to the next midnight. Admission uses `BEGIN IMMEDIATE`, then reads the clock, counts records, and inserts the evidence only if there is room. A second writer must wait or fail while the first writes. The transaction ends before invoking AI so a slow request holds no database lock. All pending requests are already counted.

The usage endpoint returns the current configured limit, current usage, remaining credits floored at zero, and the next reset. A request belongs to the window in which it was admitted even if the AI result arrives after midnight. Applying a lower limit on restart can leave a user above the new limit until reset. Prior records and their admitted limits remain available. Calendar days have an understandable reset time, with the trade-off that a user can consume two days of quota close to midnight. Reset simply advances the query window.

## 3. Edge cases and failures

| Scenario                                         | Handling                                                                                                                                                         |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Malformed input or invalid user ID               | Return a client error before admission. Cap HTTP body size and prompt length.                                                                                    |
| Two requests race for the last credit            | The first matching insert commits under the write lock. The next admission sees the new count or returns a transient storage error if the write lock stays busy. |
| Quota exhausted                                  | Return `429` with the window reset and a `Retry-After` value. A new day uses a new time range over the same ledger.                                              |
| SQLite lock or write failure during admission    | Return `503`. No AI call starts unless the admission exposes a successful commit to the application.                                                             |
| Simulated provider failure                       | Write the failed status and return `502` with the request ID. The usage row remains counted.                                                                     |
| Status write fails after admission               | Return `503` with the admitted request ID. The existing record still counts. The eventual outcome may require investigation.                                     |
| Process exits after admission                    | The committed record remains. A pending status does not prove whether work reached the provider.                                                                 |
| Response lost after admission                    | A retry with the same idempotency key can recover the known outcome or learn that it remains unknown. Retrying without a key makes a new request.                |
| Disagreeing clocks or inconsistent configuration | The local process uses host UTC time and one configured limit. A multi-instance deployment would use database time and a common quota policy.                    |

The optional `Idempotency-Key` header is scoped to a user. The ledger stores the key and a SHA-256 digest of the input for keyed calls. The raw prompt is excluded. Keys should be opaque and contain no personal information. An existing key is examined within the admission transaction before any quota rejection. An identical request with a completed outcome receives that outcome, an unresolved attempt returns `409`, and a different prompt with the same key returns `409`. This avoids reissuing a provider call whose outcome is unknown. The local sample retains the keys with the ledger, so a new logical request needs a fresh key, including on a new day.

The simulator waits 100–500 ms and fails about 15% of the time. Storage operations use a 100 ms SQLite busy timeout. In the tested blocked-`COMMIT` case, SQLite leaves the transaction open and the service rolls it back. The record is absent and the simulator is skipped. If the caller loses the response or the process dies during admission, the commit may already have persisted. Retry with the same key so the recovered ledger decides whether to replay or admit the request. If the outcome write fails after a successful admission, the committed row remains pending and the request ID supports investigation. [SQLite transaction behavior](https://www.sqlite.org/lang_transaction.html)

The local server relies on process exit to release SQLite connections and locks. An in-flight request can remain pending on shutdown. The tests cover reopening the ledger, and local smoke checks verified persistence after process exit. Power-loss durability also depends on SQLite's journaling and sync settings and the underlying filesystem. Loss of the local disk requires a backup or replica. [SQLite durability settings](https://www.sqlite.org/pragma.html#pragma_synchronous)

## 4. Scaling and trade-offs

SQLite provides a durable, queryable local store with no separate process. In-memory storage would lose the audit trail on restart. A plain file would require separate locking and indexing. SQLite serializes all writers, including requests for different users, and synchronous database calls can block the API process. Its indexed count is proportional to one user's usage in the active window. The local solution uses one application instance and one local disk.

For multiple application instances, use a shared transactional database and central time and policy. A transaction would lock or atomically increment a counter row per user and period, then append the usage record and commit both writes together. Different users would typically contend on different rows. The durable ledger would remain the billing evidence, and counters could be checked against it. Add read models, archiving, backups, and restricted access when usage and audit requirements justify them. An eventually consistent counter could admit excess spend, so it should not decide admission.

The local implementation avoids a counter table, queue, and cache because the single indexed ledger already supports the agreed quota and keeps the billing invariant easy to review. Production rollout would need policy versioning if rates become more complex, authenticated user identity, observability for admission failures and unknown outcomes, and a documented retention and reconciliation policy.

See [Architecture Trade-offs](TRADE_OFFS.md) for the extended comparison and criteria for changing the design.
