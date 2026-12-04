import {
  assignees,
  type Assignee,
  type BoardSnapshot,
  type Task,
  type TaskField,
  type TaskFields,
  type TaskPatch,
} from "./contracts.ts";

type BoardState = {
  snapshot: BoardSnapshot | null;
  selectedId: string | null;
  connected: boolean;
};
type BoardAction =
  | { type: "initial" | "snapshot"; snapshot: BoardSnapshot }
  | { type: "select"; id: string | null }
  | { type: "disconnect" };

export type BoardProblem =
  | { scope: "board"; message: string }
  | { scope: "editor" | "inline"; taskId: string; message: string };

export const emptyBoard: BoardState = {
  snapshot: null,
  selectedId: null,
  connected: false,
};

export function boardReducer(
  state: BoardState,
  action: BoardAction,
): BoardState {
  if (action.type === "disconnect")
    return state.connected ? { ...state, connected: false } : state;
  if (action.type === "select") return { ...state, selectedId: action.id };
  const incoming = action.snapshot;
  if (incoming.instanceId !== state.snapshot?.instanceId) {
    if (action.type !== "initial") return state;
    return { snapshot: incoming, connected: true, selectedId: null };
  }
  const connected = action.type === "initial" || state.connected;
  if (incoming.revision <= state.snapshot.revision) {
    return connected === state.connected ? state : { ...state, connected };
  }
  return {
    snapshot: incoming,
    connected,
    selectedId: incoming.tasks.some((task) => task.id === state.selectedId)
      ? state.selectedId
      : null,
  };
}

export function visibleProblem(
  state: BoardState,
  problem: BoardProblem | null,
): { boardMessage?: string; editorMessage?: string } {
  if (!problem) return {};
  if (problem.scope === "board") return { boardMessage: problem.message };
  if (!state.snapshot?.tasks.some((task) => task.id === problem.taskId))
    return {};
  if (problem.scope === "inline") return { boardMessage: problem.message };
  return state.selectedId === problem.taskId
    ? { editorMessage: problem.message }
    : {};
}

export function deriveViews(tasks: Task[]) {
  const counts = { todo: 0, "in-progress": 0, done: 0 };
  const people: Assignee[] = [...assignees, null];
  for (const task of tasks) counts[task.status]++;
  const groups = people.map((assignee) => ({
    assignee,
    tasks: tasks.filter((task) => task.assignee === assignee),
  }));
  return { counts, groups };
}

export const emptyDraft: TaskPatch = { changes: {}, expected: {} };

export function changeDraft<Field extends TaskField>(
  draft: TaskPatch,
  task: Task,
  field: Field,
  value: TaskFields[Field],
): TaskPatch {
  const expectedValue = Object.hasOwn(draft.expected, field)
    ? draft.expected[field]
    : task[field];
  const changes = { ...draft.changes };
  const expected = { ...draft.expected };
  if (value === expectedValue) {
    delete changes[field];
    delete expected[field];
  } else {
    changes[field] = value;
    expected[field] = expectedValue;
  }
  return { changes, expected };
}
