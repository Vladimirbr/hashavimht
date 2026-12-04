import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { createBoard, type Board } from "../src/board.ts";
import { createBoardApp } from "../src/http.ts";
import type { BoardSnapshot } from "../src/contracts.ts";

async function subscribe(base: string) {
  const response = await fetch(base + "/api/events", {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /text\/event-stream/,
  );
  assert.ok(response.body);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  return {
    async next() {
      while (!buffer.includes("\n\n")) {
        const chunk = await reader.read();
        assert.equal(chunk.done, false, "stream closed unexpectedly");
        buffer += chunk.value;
      }
      const boundary = buffer.indexOf("\n\n");
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = frame
        .split("\n")
        .find((line) => line.startsWith("event: "))
        ?.slice(7);
      const data = frame
        .split("\n")
        .find((line) => line.startsWith("data: "))
        ?.slice(6);
      assert.ok(data);
      return { event, snapshot: JSON.parse(data) as BoardSnapshot };
    },
    close: () => reader.cancel(),
  };
}

async function startBoard(t: TestContext, board: Board) {
  const { app, closeStreams } = createBoardApp(board);
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    closeStreams();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });
  await once(server, "listening");
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test("streams the same committed board to two clients and recovers with a fresh snapshot", async (t) => {
  const board = createBoard({ initialTasks: [], random: () => 0 });
  const base = await startBoard(t, board);
  const a = await subscribe(base);
  const b = await subscribe(base);
  const initial = await a.next();
  assert.equal(initial.event, "snapshot");
  assert.equal(initial.snapshot.revision, 0);
  assert.deepEqual(await b.next(), initial);

  const request = (
    method: string,
    path: string,
    body?: unknown,
    instance = initial.snapshot.instanceId,
  ) =>
    fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Board-Instance": instance,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
  const stale = await request(
    "POST",
    "/api/tasks",
    { title: "Stale" },
    "old-instance",
  );
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), { error: "board_restarted" });
  const created = await request("POST", "/api/tasks", {
    title: "Ship the board",
  });
  assert.equal(created.status, 201);
  const first = (await created.json()) as BoardSnapshot;
  assert.equal(first.revision, 1);
  assert.equal(first.activity.length, 1);
  assert.deepEqual(await a.next(), { event: "update", snapshot: first });
  assert.deepEqual(await b.next(), { event: "update", snapshot: first });

  await b.close();
  board.simulate();
  const background = await a.next();
  assert.equal(background.snapshot.revision, 2);
  assert.equal(background.snapshot.activity[0].actor, "server");
  const reconnected = await subscribe(base);
  assert.deepEqual(await reconnected.next(), {
    ...background,
    event: "snapshot",
  });

  const task = first.tasks[0];
  const conflict = await request("PATCH", "/api/tasks/" + task.id, {
    changes: { status: "done", priority: "high" },
    expected: { status: "todo", priority: "medium" },
  });
  assert.equal(conflict.status, 409);
  assert.deepEqual(await conflict.json(), {
    error: "field_conflict",
    fields: ["status"],
    snapshot: background.snapshot,
  });
  const invalid = await request("PATCH", "/api/tasks/" + task.id, {
    changes: { priority: "urgent", title: "Wrong" },
    expected: { priority: "medium", title: task.title },
  });
  assert.equal(invalid.status, 400);
  assert.deepEqual(board.getSnapshot(), background.snapshot);

  const deleted = await request("DELETE", "/api/tasks/" + task.id);
  const final = await deleted.json();
  assert.equal(deleted.status, 200);
  assert.deepEqual(await a.next(), { event: "update", snapshot: final });
  assert.deepEqual(await reconnected.next(), {
    event: "update",
    snapshot: final,
  });
  const missing = await request("PATCH", "/api/tasks/" + task.id, {
    changes: { priority: "high" },
    expected: { priority: "medium" },
  });
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), {
    error: "task_missing",
    snapshot: final,
  });
  await a.close();
  await reconnected.close();
});

test("rejects malformed UTF-8 in create and patch without changing the board", async (t) => {
  const board = createBoard({ initialTasks: [] });
  board.create({ title: "Original" });
  const before = board.getSnapshot();
  const task = before.tasks[0];
  const base = await startBoard(t, board);
  const cases = [
    ["POST", "/api/tasks", '{"title":"', '"}'],
    [
      "PATCH",
      "/api/tasks/" + task.id,
      '{"changes":{"title":"',
      '","status":"done"},"expected":{"title":"Original","status":"todo"}}',
    ],
  ];
  for (const [method, path, prefix, suffix] of cases) {
    const body = Uint8Array.from([
      ...Buffer.from(prefix),
      0xc3,
      ...Buffer.from(suffix),
    ]);
    const response = await fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Board-Instance": before.instanceId,
      },
      body,
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_request" });
    assert.deepEqual(board.getSnapshot(), before);
  }
});

test("rejects unsupported JSON charsets and escaped lone surrogates without a change", async (t) => {
  const board = createBoard({ initialTasks: [] });
  const before = board.getSnapshot();
  const url = (await startBoard(t, board)) + "/api/tasks";
  const cases = [
    {
      charset: "utf-8-",
      body: Uint8Array.from([
        ...Buffer.from('{"title":"'),
        0xc3,
        ...Buffer.from('"}'),
      ]),
      status: 415,
      error: "unsupported_charset",
    },
    {
      charset: "utf-16le",
      body: Uint8Array.from(
        Buffer.from('{"title":"Unsupported encoding"}', "utf16le"),
      ),
      status: 415,
      error: "unsupported_charset",
    },
    {
      charset: "utf-8",
      body: JSON.stringify({ title: String.fromCharCode(0xd800) }),
      status: 400,
      error: "invalid_task",
    },
  ];

  for (const { charset, body, status, error } of cases) {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=" + charset,
        "X-Board-Instance": before.instanceId,
      },
      body,
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, status, charset);
    assert.deepEqual(await response.json(), { error });
    assert.deepEqual(board.getSnapshot(), before);
  }
});
