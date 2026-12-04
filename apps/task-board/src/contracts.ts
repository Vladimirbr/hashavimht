export const assignees = ["Maya", "Jordan", "Sam"] as const;
export const statuses = ["todo", "in-progress", "done"] as const;
export const priorities = ["low", "medium", "high"] as const;
export const editableFields = [
  "title",
  "assignee",
  "status",
  "priority",
] as const;

export type Assignee = (typeof assignees)[number] | null;
export type Status = (typeof statuses)[number];
export type Priority = (typeof priorities)[number];
export type TaskFields = {
  title: string;
  assignee: Assignee;
  status: Status;
  priority: Priority;
};
export type TaskField = (typeof editableFields)[number];
export type Task = TaskFields & { id: string };
export type TaskPatch = {
  changes: Partial<TaskFields>;
  expected: Partial<TaskFields>;
};
export type Activity = {
  revision: number;
  actor: "user" | "server";
  action: "created" | "updated" | "deleted";
  at: string;
  taskId: string;
  taskTitle: string;
  changes: { field: TaskField; before: string | null; after: string | null }[];
};
export type BoardSnapshot = {
  instanceId: string;
  revision: number;
  tasks: Task[];
  activity: Activity[];
};

export const statusLabels: Record<Status, string> = {
  todo: "To do",
  "in-progress": "In progress",
  done: "Done",
};
export const priorityLabels: Record<Priority, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};
