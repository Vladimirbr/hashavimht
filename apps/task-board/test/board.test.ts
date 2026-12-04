import assert from "node:assert/strict";
import { test } from "node:test";
import { createBoard } from "../src/board.ts";
import type { Task } from "../src/contracts.ts";

const task: Task = {
  id: "task-1",
  title: "Review release",
  assignee: null,
  status: "todo",
  priority: "medium",
};

test("adds, patches, and deletes with exactly one activity entry per change", () => {
  const board = createBoard({ initialTasks: [] });
  const created = board.create({ title: "  Review release  ", assignee: null });
  assert.equal(created.kind, "ok");
  const first = board.getSnapshot().tasks[0];
  assert.equal(first.title, "Review release");
  assert.equal(first.status, "todo");
  assert.equal(first.priority, "medium");
  assert.equal(
    board.patch(first.id, {
      changes: { status: "done" },
      expected: { status: "todo" },
    }).kind,
    "ok",
  );
  assert.equal(board.remove(first.id).kind, "ok");
  const snapshot = board.getSnapshot();
  assert.equal(snapshot.revision, 3);
  assert.deepEqual(snapshot.tasks, []);
  assert.deepEqual(
    snapshot.activity.map((entry) => entry.action),
    ["deleted", "updated", "created"],
  );
});

test("combines edits to different fields and rejects a multi-field conflict atomically", () => {
  const board = createBoard({ initialTasks: [task] });
  assert.equal(
    board.patch(task.id, {
      changes: { status: "done" },
      expected: { status: "todo" },
    }).kind,
    "ok",
  );
  assert.equal(
    board.patch(task.id, {
      changes: { assignee: "Maya" },
      expected: { assignee: null },
    }).kind,
    "ok",
  );
  const previous = board.getSnapshot();
  assert.deepEqual(previous.tasks[0], {
    ...task,
    assignee: "Maya",
    status: "done",
  });
  assert.deepEqual(
    board.patch(task.id, {
      changes: { priority: "high", status: "in-progress" },
      expected: { priority: "medium", status: "todo" },
    }),
    { kind: "conflict", fields: ["status"] },
  );
  assert.equal(
    board.patch(task.id, {
      changes: { priority: "high", status: "bad" },
      expected: { priority: "medium", status: "done" },
    }).kind,
    "invalid",
  );
  assert.equal(
    board.patch(task.id, { changes: { priority: "high" }, expected: {} }).kind,
    "invalid",
  );
  assert.equal(
    board.patch(task.id, {
      changes: { status: "done" },
      expected: { status: "done" },
    }).kind,
    "ok",
  );
  assert.equal(board.remove("missing").kind, "missing");
  assert.deepEqual(board.getSnapshot(), previous);
});

test("uses valid server changes, keeps recent history bounded, and skips empty boards", () => {
  const board = createBoard({ initialTasks: [task], random: () => 0 });
  for (let i = 0; i < 35; i++) board.simulate();
  const snapshot = board.getSnapshot();
  assert.equal(snapshot.revision, 35);
  assert.equal(snapshot.activity.length, 30);
  assert.equal(snapshot.activity[0].revision, 35);
  assert.equal(snapshot.activity[29].revision, 6);
  assert.ok(snapshot.activity.every((entry) => entry.actor === "server"));
  assert.equal(board.remove(task.id).kind, "ok");
  const empty = board.getSnapshot();
  board.simulate();
  assert.deepEqual(board.getSnapshot(), empty);
});

test("activity identifies separate tasks with the same title", () => {
  const board = createBoard({ initialTasks: [] });
  board.create({ title: "Same title" });
  board.create({ title: "Same title" });
  const { tasks, activity } = board.getSnapshot();
  assert.notEqual(tasks[0].id, tasks[1].id);
  assert.deepEqual(
    activity.map((entry) => entry.taskId),
    [tasks[1].id, tasks[0].id],
  );
});
