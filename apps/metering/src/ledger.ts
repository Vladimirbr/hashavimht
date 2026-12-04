import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const DAY_MS = 86_400_000;

export type Outcome = "succeeded" | "failed";
type ExistingStatus = Outcome | "pending";
type RequestKey = { value: string; hash: string };
type ExistingRequest = {
  request_id: string;
  request_hash: string;
  status: ExistingStatus;
};
type Usage = {
  limit: number;
  used: number;
  remaining: number;
  resetsAt: string;
};
type Admission =
  | { kind: "accepted"; requestId: string }
  | { kind: "quota_exceeded"; usage: Usage; retryAfter: number }
  | { kind: "existing"; requestId: string; status: ExistingStatus }
  | { kind: "key_conflict" };

export function openLedger(path: string) {
  const db = new DatabaseSync(path, { timeout: 100 });
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS usage (
        request_id TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NOT NULL CHECK (length(user_id) BETWEEN 1 AND 64),
        accepted_at INTEGER NOT NULL,
        quota_limit INTEGER NOT NULL CHECK (quota_limit > 0),
        status TEXT NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed')),
        idempotency_key TEXT,
        request_hash TEXT,
        CHECK ((idempotency_key IS NULL) = (request_hash IS NULL))
      ) STRICT;
      CREATE INDEX IF NOT EXISTS usage_user_time ON usage (user_id, accepted_at);
      CREATE UNIQUE INDEX IF NOT EXISTS usage_user_key ON usage (user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL;
    `);
    const count = db.prepare(
      "SELECT count(*) AS used FROM usage WHERE user_id = ? AND accepted_at >= ? AND accepted_at < ?",
    );
    const insert = db.prepare(
      `INSERT INTO usage (request_id, user_id, accepted_at, quota_limit, status, idempotency_key, request_hash)
       VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
    );
    const lookup = db.prepare(
      "SELECT request_id, request_hash, status FROM usage WHERE user_id = ? AND idempotency_key = ?",
    );
    const finish = db.prepare(
      "UPDATE usage SET status = ? WHERE request_id = ? AND status = 'pending'",
    );

    function currentUsage(userId: string, limit: number, now: number): Usage {
      const start = Math.floor(now / DAY_MS) * DAY_MS;
      const end = start + DAY_MS;
      const { used } = count.get(userId, start, end) as { used: number };
      return {
        limit,
        used,
        remaining: Math.max(0, limit - used),
        resetsAt: new Date(end).toISOString(),
      };
    }

    return {
      admit(
        userId: string,
        limit: number,
        clock: () => number,
        key?: RequestKey,
      ): Admission {
        db.exec("BEGIN IMMEDIATE");
        try {
          if (key) {
            const existing = lookup.get(userId, key.value) as
              ExistingRequest | undefined;
            if (existing) {
              db.exec("COMMIT");
              return existing.request_hash === key.hash
                ? {
                    kind: "existing",
                    requestId: existing.request_id,
                    status: existing.status,
                  }
                : { kind: "key_conflict" };
            }
          }
          const now = clock();
          const usage = currentUsage(userId, limit, now);
          if (usage.remaining === 0) {
            db.exec("COMMIT");
            return {
              kind: "quota_exceeded",
              usage,
              retryAfter: Math.ceil((Date.parse(usage.resetsAt) - now) / 1000),
            };
          }
          const requestId = randomUUID();
          insert.run(
            requestId,
            userId,
            now,
            limit,
            key?.value ?? null,
            key?.hash ?? null,
          );
          db.exec("COMMIT");
          return { kind: "accepted", requestId };
        } catch (error) {
          if (db.isTransaction) db.exec("ROLLBACK");
          throw error;
        }
      },
      getUsage(userId: string, limit: number, clock: () => number): Usage {
        return currentUsage(userId, limit, clock());
      },
      finish(requestId: string, outcome: Outcome) {
        if (finish.run(outcome, requestId).changes !== 1) {
          throw new Error("Expected one pending usage record");
        }
      },
      close() {
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

export type Ledger = ReturnType<typeof openLedger>;
