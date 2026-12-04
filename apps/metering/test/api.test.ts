import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { createApp } from "../src/app.ts";
import { openLedger } from "../src/ledger.ts";

type Simulator = (prompt: string) => Promise<void>;

async function fixture(t: TestContext, simulate: Simulator = async () => {}) {
  const directory = mkdtempSync(join(tmpdir(), "metering-test-"));
  const path = join(directory, "usage.sqlite");
  let now = Date.parse("2026-12-04T23:59:59.999Z");
  const ledger = openLedger(path);
  const server = createApp({
    ledger,
    limit: 1,
    now: () => now,
    simulate,
    reportError: () => {},
  }).listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    ledger.close();
    rmSync(directory, { recursive: true, force: true });
  });
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/users`;
  return {
    path,
    advanceOneMillisecond: () => now++,
    post: (user = "alice", body: unknown = { prompt: "hello" }, key?: string) =>
      fetch(`${base}/${user}/ai-requests`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(key === undefined ? {} : { "Idempotency-Key": key }),
        },
        body: JSON.stringify(body),
      }),
    postRaw: (
      body: string | Uint8Array<ArrayBuffer>,
      contentType = "application/json",
    ) =>
      fetch(`${base}/alice/ai-requests`, {
        method: "POST",
        headers: { "Content-Type": contentType },
        body,
      }),
    usage: (user = "alice") => fetch(`${base}/${user}/usage`),
  };
}

test("enforces quota per user and resets exactly at midnight UTC", async (t) => {
  const api = await fixture(t);
  assert.deepEqual(await (await api.usage()).json(), {
    limit: 1,
    used: 0,
    remaining: 1,
    resetsAt: "2026-12-05T00:00:00.000Z",
  });
  assert.equal((await api.post()).status, 200);
  const rejected = await api.post();
  assert.equal(rejected.status, 429);
  assert.equal(rejected.headers.get("Retry-After"), "1");
  assert.equal((await api.post("bob")).status, 200);
  api.advanceOneMillisecond();
  assert.deepEqual(await (await api.usage()).json(), {
    limit: 1,
    used: 0,
    remaining: 1,
    resetsAt: "2026-12-06T00:00:00.000Z",
  });
  assert.equal((await api.post()).status, 200);
});

test("admits only one of two overlapping requests for the last credit", async (t) => {
  const started = Promise.withResolvers<void>();
  const result = Promise.withResolvers<void>();
  let calls = 0;
  const api = await fixture(t, async () => {
    calls++;
    started.resolve();
    return result.promise;
  });
  const first = api.post("alice", { prompt: "hello" }, "in-flight");
  try {
    const firstEvent = await Promise.race([
      started.promise.then(() => "started"),
      first.then((response) => response.status),
    ]);
    assert.equal(firstEvent, "started");
    assert.equal((await (await api.usage()).json()).used, 1);
    const second = await api.post();
    assert.equal(second.status, 429);
    const duplicate = await api.post("alice", { prompt: "hello" }, "in-flight");
    assert.equal(duplicate.status, 409);
    assert.equal((await duplicate.json()).error, "request_unresolved");
    const conflict = await api.post(
      "alice",
      { prompt: "different" },
      "in-flight",
    );
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).error, "idempotency_conflict");
  } finally {
    result.resolve();
    assert.equal((await first).status, 200);
  }
  assert.equal((await (await api.usage()).json()).used, 1);
  assert.equal(calls, 1);
});

test("returns 503 while a second connection holds the write lock", async (t) => {
  let calls = 0;
  const api = await fixture(t, async () => {
    calls++;
  });
  const writer = new DatabaseSync(api.path);
  try {
    writer.exec("BEGIN IMMEDIATE");
    assert.equal((await api.post()).status, 503);
  } finally {
    writer.close();
  }
  assert.equal(calls, 0);
  assert.equal((await (await api.usage()).json()).used, 0);
  assert.equal((await api.post()).status, 200);
});

test("rolls back a blocked commit before starting AI", async (t) => {
  let calls = 0;
  const api = await fixture(t, async () => {
    calls++;
  });
  const reader = new DatabaseSync(api.path);
  try {
    reader.exec("BEGIN");
    reader.prepare("SELECT count(*) FROM usage").get();
    const rejected = await api.post("alice", { prompt: "hello" }, "retry");
    assert.equal(rejected.status, 503);
    assert.deepEqual(await rejected.json(), { error: "storage_unavailable" });
  } finally {
    reader.close();
  }
  assert.equal(calls, 0);
  assert.equal((await (await api.usage()).json()).used, 0);
  assert.equal(
    (await api.post("alice", { prompt: "hello" }, "retry")).status,
    200,
  );
  assert.equal(calls, 1);
});

test("preserves the charge and request ID when storing the AI outcome fails", async (t) => {
  const started = Promise.withResolvers<void>();
  const result = Promise.withResolvers<void>();
  let calls = 0;
  const api = await fixture(t, async () => {
    calls++;
    started.resolve();
    await result.promise;
  });
  const first = api.post("alice", { prompt: "hello" }, "locked-outcome");
  try {
    assert.equal(
      await Promise.race([
        started.promise.then(() => "started"),
        first.then((response) => response.status),
      ]),
      "started",
    );
    const writer = new DatabaseSync(api.path);
    try {
      writer.exec("BEGIN IMMEDIATE");
      const row = writer.prepare("SELECT request_id, status FROM usage").get();
      assert.equal(row?.status, "pending");
      result.resolve();
      const failed = await first;
      assert.equal(failed.status, 503);
      assert.deepEqual(await failed.json(), {
        error: "storage_unavailable",
        requestId: row.request_id,
      });
      assert.equal(
        writer.prepare("SELECT status FROM usage").get()?.status,
        "pending",
      );
    } finally {
      writer.close();
    }
  } finally {
    result.resolve();
    await first;
  }
  assert.equal((await (await api.usage()).json()).used, 1);
  const replay = await api.post("alice", { prompt: "hello" }, "locked-outcome");
  assert.equal(replay.status, 409);
  assert.equal((await replay.json()).error, "request_unresolved");
  assert.equal(calls, 1);
});

test("preserves billing evidence for AI failures across database reopen", async (t) => {
  let calls = 0;
  const api = await fixture(t, async () => {
    calls++;
    throw new Error("private simulator error");
  });
  const failed = await api.post("alice", { prompt: "hello" }, "failed");
  assert.equal(failed.status, 502);
  const error = await failed.json();
  assert.equal(error.error, "ai_failed");
  assert.equal(typeof error.requestId, "string");
  assert.equal((await api.post()).status, 429);
  const replay = await api.post("alice", { prompt: "hello" }, "failed");
  assert.equal(replay.status, 502);
  assert.deepEqual(await replay.json(), error);
  assert.equal(calls, 1);

  const verifier = new DatabaseSync(api.path, { readOnly: true });
  try {
    const row = verifier
      .prepare(
        "SELECT request_id, user_id, accepted_at, quota_limit, status FROM usage WHERE request_id = ?",
      )
      .get(error.requestId);
    assert.deepEqual(
      { ...row },
      {
        request_id: error.requestId,
        user_id: "alice",
        accepted_at: Date.parse("2026-12-04T23:59:59.999Z"),
        quota_limit: 1,
        status: "failed",
      },
    );
  } finally {
    verifier.close();
  }
});

test("keeps an accepted request chargeable after closing without an AI outcome", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "metering-reopen-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "usage.sqlite");
  const now = () => Date.parse("2026-12-04T12:00:00.000Z");
  const key = { value: "interrupted", hash: "test-prompt-hash" };
  const before = openLedger(path);
  try {
    assert.equal(before.admit("alice", 1, now, key).kind, "accepted");
  } finally {
    before.close();
  }
  const after = openLedger(path);
  try {
    assert.equal(after.getUsage("alice", 1, now).used, 1);
    assert.equal(after.admit("alice", 1, now).kind, "quota_exceeded");
    const original = after.admit("alice", 1, now, key);
    assert.equal(original.kind, "existing");
    assert.equal(original.status, "pending");
  } finally {
    after.close();
  }
});

test("rejects invalid JSON and invalid prompts without charging", async (t) => {
  let calls = 0;
  const api = await fixture(t, async () => {
    calls++;
  });
  assert.equal((await api.postRaw("{")).status, 400);
  const malformed = Buffer.concat([
    Buffer.from('{"prompt":"'),
    Buffer.from([0xc3]),
    Buffer.from('"}'),
  ]);
  const rejected = await api.postRaw(Uint8Array.from(malformed));
  assert.equal(rejected.status, 400);
  assert.deepEqual(await rejected.json(), { error: "invalid_json" });
  const utf16 = Uint8Array.from(Buffer.from('{"prompt":"hello"}', "utf16le"));
  assert.equal(
    (await api.postRaw(utf16, "application/json; charset=utf-16le")).status,
    415,
  );
  assert.equal((await api.post("alice", { prompt: " " })).status, 400);
  assert.equal(
    (await api.post("alice", { prompt: String.fromCharCode(0xd800) })).status,
    400,
  );
  assert.equal((await api.post("invalid%20user")).status, 400);
  assert.equal((await (await api.usage()).json()).used, 0);
  assert.equal(calls, 0);
});

test("replays a completed request before checking an exhausted quota", async (t) => {
  const api = await fixture(t);
  const original = await api.post("alice", { prompt: "hello" }, "retry-1");
  assert.equal(original.status, 200);
  const replay = await api.post("alice", { prompt: "hello" }, "retry-1");
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), await original.json());
  assert.equal(
    (await api.post("alice", { prompt: "different" }, "retry-1")).status,
    409,
  );
  assert.equal(
    (await api.post("bob", { prompt: "hello" }, "retry-1")).status,
    200,
  );
  assert.equal((await (await api.usage()).json()).used, 1);
});
