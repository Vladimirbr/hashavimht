import { useState, type FormEvent } from "react";
import { changeDraft, deriveViews, emptyDraft } from "./client-state.ts";
import {
  assignees,
  priorities,
  priorityLabels,
  statuses,
  statusLabels,
  type Activity,
  type Assignee,
  type Priority,
  type Status,
  type Task,
  type TaskPatch,
} from "./contracts.ts";

function PersonOptions() {
  return (
    <>
      <option value="">Unassigned</option>
      {assignees.map((person) => (
        <option key={person}>{person}</option>
      ))}
    </>
  );
}

function StatusOptions() {
  return (
    <>
      {statuses.map((status) => (
        <option key={status} value={status}>
          {statusLabels[status]}
        </option>
      ))}
    </>
  );
}

function PriorityOptions() {
  return (
    <>
      {priorities.map((priority) => (
        <option key={priority} value={priority}>
          {priorityLabels[priority]}
        </option>
      ))}
    </>
  );
}

export function NewTask({
  disabled,
  create,
}: {
  disabled: boolean;
  create: (title: string, assignee: Assignee) => Promise<boolean>;
}) {
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState<Assignee>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim()) return;
    if (await create(title, assignee)) {
      setTitle("");
      setAssignee(null);
    }
  }
  return (
    <form className="new-task" onSubmit={submit}>
      <label>
        New task
        <input
          required
          maxLength={120}
          placeholder="What needs to be done?"
          value={title}
          disabled={disabled}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <label>
        Assign to
        <select
          value={assignee ?? ""}
          disabled={disabled}
          onChange={(event) =>
            setAssignee((event.target.value || null) as Assignee)
          }
        >
          <PersonOptions />
        </select>
      </label>
      <button
        className="primary"
        disabled={disabled || !title.trim()}
        type="submit"
      >
        Add task
      </button>
    </form>
  );
}

export function TaskList({
  tasks,
  selectedId,
  blocked,
  pending,
  openTask,
  setStatus,
}: {
  tasks: Task[];
  selectedId: string | null;
  blocked: boolean;
  pending: boolean;
  openTask: (id: string) => void;
  setStatus: (task: Task, status: Status) => void;
}) {
  return (
    <>
      {tasks.length === 0 ? (
        <p className="empty">No tasks yet. Add a task to get started.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Title</th>
                <th scope="col">Assignee</th>
                <th scope="col">Status</th>
                <th scope="col">Priority</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => (
                <tr
                  key={task.id}
                  className={task.id === selectedId ? "selected" : undefined}
                >
                  <td>
                    <button
                      className="task-link"
                      aria-pressed={task.id === selectedId}
                      disabled={pending}
                      onClick={() => openTask(task.id)}
                    >
                      {task.title}
                    </button>
                  </td>
                  <td>{task.assignee ?? "Unassigned"}</td>
                  <td>
                    <select
                      className={`status ${task.status}`}
                      aria-label={`Status for ${task.title}`}
                      disabled={blocked}
                      value={task.status}
                      onChange={(event) =>
                        setStatus(task, event.target.value as Status)
                      }
                    >
                      <StatusOptions />
                    </select>
                  </td>
                  <td>
                    <span className={`priority ${task.priority}`}>
                      {priorityLabels[task.priority]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function TaskEditor({
  task,
  blocked,
  pending,
  message,
  save,
  remove,
  clearError,
}: {
  task: Task;
  blocked: boolean;
  pending: boolean;
  message?: string;
  save: (draft: TaskPatch) => Promise<boolean>;
  remove: () => void;
  clearError: () => void;
}) {
  const [draft, setDraft] = useState(emptyDraft);
  const values = { ...task, ...draft.changes };
  const dirty = Object.keys(draft.changes).length > 0;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (dirty && values.title.trim() && (await save(draft)))
      setDraft(emptyDraft);
  }
  return (
    <form className="editor" onSubmit={submit}>
      <label>
        Title
        <input
          required
          maxLength={120}
          value={values.title}
          disabled={pending}
          onChange={(event) =>
            setDraft(changeDraft(draft, task, "title", event.target.value))
          }
        />
      </label>
      <label>
        Assignee
        <select
          value={values.assignee ?? ""}
          disabled={pending}
          onChange={(event) =>
            setDraft(
              changeDraft(
                draft,
                task,
                "assignee",
                (event.target.value || null) as Assignee,
              ),
            )
          }
        >
          <PersonOptions />
        </select>
      </label>
      <div className="editor-row">
        <label>
          Status
          <select
            value={values.status}
            disabled={pending}
            onChange={(event) =>
              setDraft(
                changeDraft(
                  draft,
                  task,
                  "status",
                  event.target.value as Status,
                ),
              )
            }
          >
            <StatusOptions />
          </select>
        </label>
        <label>
          Priority
          <select
            value={values.priority}
            disabled={pending}
            onChange={(event) =>
              setDraft(
                changeDraft(
                  draft,
                  task,
                  "priority",
                  event.target.value as Priority,
                ),
              )
            }
          >
            <PriorityOptions />
          </select>
        </label>
      </div>
      {message && (
        <p className="notice" role="alert">
          {message}
        </p>
      )}
      <div className="editor-actions">
        <button
          className="primary"
          type="submit"
          disabled={blocked || !dirty || !values.title.trim()}
        >
          Save changes
        </button>
        {(dirty || message) && (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setDraft(emptyDraft);
              clearError();
            }}
          >
            Reload values
          </button>
        )}
        <button
          className="danger"
          type="button"
          disabled={blocked}
          onClick={remove}
        >
          Delete task
        </button>
      </div>
    </form>
  );
}

type Views = ReturnType<typeof deriveViews>;

export function Summary({ views }: { views: Views }) {
  return (
    <div className="summary-layout">
      <div>
        <h3>By status</h3>
        <dl className="metrics">
          {statuses.map((status) => (
            <div key={status}>
              <dt>{statusLabels[status]}</dt>
              <dd>{views.counts[status]}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div>
        <h3>By assignee</h3>
        <dl className="metrics">
          {views.groups.map((group) => (
            <div key={group.assignee ?? "unassigned"}>
              <dt>{group.assignee ?? "Unassigned"}</dt>
              <dd>{group.tasks.length}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

export function AssigneeView({
  groups,
  blocked,
  setPriority,
}: {
  groups: Views["groups"];
  blocked: boolean;
  setPriority: (task: Task, priority: Priority) => void;
}) {
  return (
    <div className="groups">
      {groups.map((group) => (
        <section
          className="group"
          key={group.assignee ?? "unassigned"}
          aria-label={group.assignee ?? "Unassigned"}
        >
          <h3>{group.assignee ?? "Unassigned"}</h3>
          {group.tasks.length ? (
            <ul>
              {group.tasks.map((task) => (
                <li key={task.id}>
                  <div>
                    <span className="group-task">{task.title}</span>
                    <small>{statusLabels[task.status]}</small>
                  </div>
                  <select
                    aria-label={`Priority for ${task.title}`}
                    value={task.priority}
                    disabled={blocked}
                    onChange={(event) =>
                      setPriority(task, event.target.value as Priority)
                    }
                  >
                    <PriorityOptions />
                  </select>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">No tasks</p>
          )}
        </section>
      ))}
    </div>
  );
}

const fieldLabels = {
  title: "Title",
  assignee: "Assignee",
  status: "Status",
  priority: "Priority",
};

export function ActivityLog({ entries }: { entries: Activity[] }) {
  if (entries.length === 0)
    return <p className="empty">Task changes will appear here.</p>;
  return (
    <ol className="activity">
      {entries.map((entry) => (
        <li key={entry.revision}>
          <div className="activity-meta">
            <span
              className={entry.actor === "server" ? "source server" : "source"}
            >
              {entry.actor === "server" ? "Mock server" : "User"}
            </span>
            <time dateTime={entry.at}>
              {new Date(entry.at).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              })}
            </time>
          </div>
          <p>
            <strong>{entry.taskTitle}</strong> {entry.action}
          </p>
          {entry.changes.length > 0 && (
            <small>
              {entry.changes
                .map(
                  ({ field, before, after }) =>
                    `${fieldLabels[field]}: ${before ?? "Unassigned"} → ${after ?? "Unassigned"}`,
                )
                .join(" · ")}
            </small>
          )}
        </li>
      ))}
    </ol>
  );
}
