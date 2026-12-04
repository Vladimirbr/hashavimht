import assert from "node:assert/strict";
import { test } from "node:test";
import {
  boardReducer,
  deriveViews,
  emptyBoard,
  emptyDraft,
  changeDraft,
  visibleProblem,
} from "../src/client-state.ts";
import type { BoardSnapshot, Task } from "../src/contracts.ts";

const task: Task = {
  id: "1",
  title: "Review",
  assignee: null,
  status: "todo",
  priority: "low",
};
const snapshot = (
  revision: number,
  tasks: Task[] = [task],
  instanceId = "a",
): BoardSnapshot => ({
  instanceId,
  revision,
  tasks,
  activity: [],
});

test("ignores duplicate and stale snapshots while an equal reconnect unlocks the UI", () => {
  const first = boardReducer(emptyBoard, {
    type: "initial",
    snapshot: snapshot(1),
  });
  const updated = boardReducer(first, {
    type: "snapshot",
    snapshot: snapshot(3, [{ ...task, status: "done" }]),
  });
  assert.equal(
    boardReducer(updated, { type: "snapshot", snapshot: snapshot(3) }),
    updated,
  );
  assert.equal(
    boardReducer(updated, { type: "snapshot", snapshot: snapshot(2) }),
    updated,
  );
  const disconnected = boardReducer(updated, { type: "disconnect" });
  assert.equal(disconnected.connected, false);
  const reconnected = boardReducer(disconnected, {
    type: "initial",
    snapshot: snapshot(3),
  });
  assert.equal(reconnected.connected, true);
  assert.equal(reconnected.snapshot?.tasks[0].status, "done");
});

test("accepts a restarted instance only through an initial event and clears deleted selections", () => {
  const first = boardReducer(emptyBoard, {
    type: "initial",
    snapshot: snapshot(5),
  });
  const selected = boardReducer(first, { type: "select", id: "1" });
  assert.equal(
    boardReducer(selected, {
      type: "snapshot",
      snapshot: snapshot(0, [], "b"),
    }),
    selected,
  );
  const restarted = boardReducer(selected, {
    type: "initial",
    snapshot: snapshot(0, [], "b"),
  });
  assert.equal(restarted.selectedId, null);
  assert.equal(
    boardReducer(restarted, { type: "snapshot", snapshot: snapshot(6) }),
    restarted,
  );
  const deleted = boardReducer(selected, {
    type: "snapshot",
    snapshot: snapshot(6, []),
  });
  assert.equal(deleted.selectedId, null);
});

test("a delayed editor conflict after remote deletion cannot surface as a board error", () => {
  const opened = boardReducer(
    boardReducer(emptyBoard, { type: "initial", snapshot: snapshot(1) }),
    { type: "select", id: task.id },
  );
  const problem = {
    scope: "editor",
    taskId: task.id,
    message: "A field you changed was updated elsewhere.",
  } as const;
  assert.deepEqual(visibleProblem(opened, problem), {
    editorMessage: problem.message,
  });

  const deleted = boardReducer(opened, {
    type: "snapshot",
    snapshot: snapshot(3, []),
  });
  const afterDelayedConflict = boardReducer(deleted, {
    type: "snapshot",
    snapshot: snapshot(2),
  });
  assert.equal(afterDelayedConflict, deleted);
  assert.deepEqual(visibleProblem(afterDelayedConflict, problem), {});
  assert.deepEqual(
    visibleProblem(afterDelayedConflict, { ...problem, scope: "inline" }),
    {},
  );
  assert.deepEqual(
    visibleProblem(boardReducer(opened, { type: "select", id: null }), problem),
    {},
  );
  assert.deepEqual(
    visibleProblem(afterDelayedConflict, {
      scope: "board",
      message: "Reconnecting",
    }),
    {
      boardMessage: "Reconnecting",
    },
  );
});

test("derives status counts and assignee groups together after reassignment", () => {
  const before = deriveViews([task]);
  assert.equal(
    before.groups.find((group) => group.assignee === null)?.tasks.length,
    1,
  );
  const after = deriveViews([{ ...task, assignee: "Maya", status: "done" }]);
  assert.deepEqual(after.counts, { todo: 0, "in-progress": 0, done: 1 });
  assert.equal(
    after.groups.find((group) => group.assignee === "Maya")?.tasks[0].status,
    "done",
  );
  assert.equal(
    after.groups.find((group) => group.assignee === null)?.tasks.length,
    0,
  );
});

test("draft tracks only changed fields and keeps the original value through a background change", () => {
  const firstEdit = changeDraft(emptyDraft, task, "title", "My draft");
  const background = {
    ...task,
    title: "Remote title",
    status: "done",
  } as const;
  const nextEdit = changeDraft(
    firstEdit,
    background,
    "title",
    "My updated draft",
  );
  assert.deepEqual(nextEdit, {
    changes: { title: "My updated draft" },
    expected: { title: "Review" },
  });
  assert.deepEqual(
    { ...background, ...nextEdit.changes },
    { ...background, title: "My updated draft" },
  );
  assert.deepEqual(
    changeDraft(nextEdit, background, "title", "Review"),
    emptyDraft,
  );
});
