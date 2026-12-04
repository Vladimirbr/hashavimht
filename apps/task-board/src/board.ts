import { randomUUID } from "node:crypto";
import {
  assignees,
  editableFields,
  priorities,
  statuses,
  type Activity,
  type BoardSnapshot,
  type Task,
  type TaskField,
  type TaskFields,
} from "./contracts.ts";

type Options = {
  initialTasks?: Task[];
  random?: () => number;
  now?: () => Date;
};
type Result =
  | { kind: "ok" }
  | { kind: "invalid" }
  | { kind: "missing" }
  | { kind: "conflict"; fields: TaskField[] };

function seedTasks(): Task[] {
  const seeds: TaskFields[] = [
    {
      title: "Draft the release checklist",
      assignee: "Maya",
      status: "in-progress",
      priority: "high",
    },
    {
      title: "Review onboarding copy",
      assignee: "Jordan",
      status: "todo",
      priority: "medium",
    },
    {
      title: "Verify the staging deployment",
      assignee: "Sam",
      status: "done",
      priority: "high",
    },
    {
      title: "Triage open feedback",
      assignee: null,
      status: "todo",
      priority: "low",
    },
  ];
  return seeds.map((fields) => ({ ...fields, id: randomUUID() }));
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validField(key: TaskField, value: unknown): boolean {
  switch (key) {
    case "title":
      return (
        typeof value === "string" &&
        value.isWellFormed() &&
        value.trim().length > 0 &&
        value.trim().length <= 120
      );
    case "assignee":
      return value === null || assignees.some((assignee) => value === assignee);
    case "status":
      return statuses.some((status) => value === status);
    case "priority":
      return priorities.some((priority) => value === priority);
  }
}

function parseFields(input: unknown): Partial<TaskFields> | null {
  if (!object(input)) return null;
  if (
    Object.keys(input).some(
      (key) => !editableFields.some((field) => key === field),
    )
  )
    return null;
  for (const field of editableFields) {
    if (Object.hasOwn(input, field) && !validField(field, input[field]))
      return null;
  }
  return {
    ...input,
    ...(typeof input.title === "string" ? { title: input.title.trim() } : {}),
  };
}

export function createBoard({
  initialTasks = seedTasks(),
  random = Math.random,
  now = () => new Date(),
}: Options = {}) {
  let snapshot: BoardSnapshot = {
    instanceId: randomUUID(),
    revision: 0,
    tasks: initialTasks.map((task) => ({ ...task })),
    activity: [],
  };
  const listeners = new Set<(snapshot: BoardSnapshot) => void>();

  function commit(
    tasks: Task[],
    details: Omit<Activity, "revision" | "at">,
  ): Result {
    const revision = snapshot.revision + 1;
    const entry: Activity = { ...details, revision, at: now().toISOString() };
    snapshot = {
      ...snapshot,
      tasks,
      revision,
      activity: [entry, ...snapshot.activity].slice(0, 30),
    };
    for (const notify of listeners) notify(snapshot);
    return { kind: "ok" };
  }

  function patch(
    id: string,
    input: unknown,
    actor: Activity["actor"] = "user",
  ): Result {
    const current = snapshot.tasks.find((task) => task.id === id);
    if (!current) return { kind: "missing" };
    if (!object(input)) return { kind: "invalid" };
    const changes = parseFields(input.changes);
    const expected = parseFields(input.expected);
    if (!changes || !expected) return { kind: "invalid" };
    const fields = editableFields.filter((field) =>
      Object.hasOwn(changes, field),
    );
    if (
      fields.length !== Object.keys(expected).length ||
      fields.some((field) => !Object.hasOwn(expected, field))
    ) {
      return { kind: "invalid" };
    }
    const conflicting = fields.filter(
      (field) => current[field] !== expected[field],
    );
    if (conflicting.length) return { kind: "conflict", fields: conflicting };
    const updated = { ...current, ...changes };
    const differences = fields.filter(
      (field) => current[field] !== updated[field],
    );
    if (!differences.length) return { kind: "ok" };
    return commit(
      snapshot.tasks.map((task) => (task.id === id ? updated : task)),
      {
        action: "updated",
        actor,
        taskId: id,
        taskTitle: updated.title,
        changes: differences.map((field) => ({
          field,
          before: current[field],
          after: updated[field],
        })),
      },
    );
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(notify: (snapshot: BoardSnapshot) => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    create(input: unknown): Result {
      const fields = parseFields(input);
      if (
        !fields ||
        fields.title === undefined ||
        Object.hasOwn(fields, "status") ||
        Object.hasOwn(fields, "priority")
      ) {
        return { kind: "invalid" };
      }
      const task: Task = {
        id: randomUUID(),
        title: fields.title,
        assignee: fields.assignee ?? null,
        status: "todo",
        priority: "medium",
      };
      return commit([...snapshot.tasks, task], {
        action: "created",
        actor: "user",
        taskId: task.id,
        taskTitle: task.title,
        changes: [],
      });
    },
    patch,
    remove(id: string): Result {
      const task = snapshot.tasks.find((item) => item.id === id);
      if (!task) return { kind: "missing" };
      return commit(
        snapshot.tasks.filter((item) => item.id !== id),
        {
          action: "deleted",
          actor: "user",
          taskId: id,
          taskTitle: task.title,
          changes: [],
        },
      );
    },
    simulate() {
      const task = snapshot.tasks[Math.floor(random() * snapshot.tasks.length)];
      if (!task) return;
      if (random() < 0.5) {
        const options = statuses.filter((status) => status !== task.status);
        patch(
          task.id,
          {
            changes: { status: options[Math.floor(random() * options.length)] },
            expected: { status: task.status },
          },
          "server",
        );
      } else {
        const options = priorities.filter(
          (priority) => priority !== task.priority,
        );
        patch(
          task.id,
          {
            changes: {
              priority: options[Math.floor(random() * options.length)],
            },
            expected: { priority: task.priority },
          },
          "server",
        );
      }
    },
  };
}

export type Board = ReturnType<typeof createBoard>;
