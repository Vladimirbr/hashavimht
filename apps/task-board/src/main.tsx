import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { deriveViews } from "./client-state.ts";
import { useBoard } from "./use-board.ts";
import {
  ActivityLog,
  AssigneeView,
  NewTask,
  Summary,
  TaskEditor,
  TaskList,
} from "./views.tsx";
import "./styles.css";

function App() {
  const { state, pending, problem, mutate, select, dismissProblem } =
    useBoard();
  const { snapshot, connected, selectedId } = state;
  const task = snapshot?.tasks.find((item) => item.id === selectedId);
  const blocked = pending || !connected;
  const views = deriveViews(snapshot?.tasks ?? []);
  const editorMessage =
    task && problem?.taskId === task.id ? problem.message : undefined;
  const boardMessage =
    problem && (!editorMessage || problem.taskId === null)
      ? problem.message
      : undefined;

  return (
    <main className="shell">
      <header className="page-header">
        <div>
          <h1>Team task board</h1>
          <p>{snapshot?.tasks.length ?? 0} tasks</p>
        </div>
        <span
          role="status"
          className={connected ? "connection live" : "connection"}
        >
          {connected
            ? "Live updates"
            : snapshot
              ? "Reconnecting"
              : "Connecting"}
        </span>
      </header>
      {boardMessage && (
        <p className="notice" role="alert">
          {boardMessage}
        </p>
      )}
      <section className="card summary" aria-labelledby="summary-title">
        <h2 id="summary-title">Board summary</h2>
        <Summary views={views} />
      </section>
      <div className="work-area">
        <section className="card task-list" aria-labelledby="tasks-title">
          <h2 id="tasks-title">Tasks</h2>
          <NewTask
            key={snapshot?.instanceId}
            disabled={blocked}
            create={(title, assignee) =>
              mutate("POST", null, { title, assignee })
            }
          />
          <TaskList
            tasks={snapshot?.tasks ?? []}
            selectedId={selectedId}
            blocked={blocked}
            pending={pending}
            openTask={select}
            setStatus={(item, status) =>
              void mutate("PATCH", item.id, {
                changes: { status },
                expected: { status: item.status },
              })
            }
          />
        </section>
        <section className="card" aria-labelledby="editor-title">
          <h2 id="editor-title">Task editor</h2>
          {task ? (
            <TaskEditor
              key={`${snapshot?.instanceId}:${task.id}`}
              task={task}
              blocked={blocked}
              pending={pending}
              message={editorMessage}
              save={(draft) => mutate("PATCH", task.id, draft, true)}
              remove={() => void mutate("DELETE", task.id)}
              clearError={dismissProblem}
            />
          ) : (
            <p className="empty">Select a task from the list to edit it.</p>
          )}
        </section>
      </div>
      <div className="work-area lower">
        <section className="card" aria-labelledby="assignee-title">
          <h2 id="assignee-title">Assignee view</h2>
          <AssigneeView
            groups={views.groups}
            blocked={blocked}
            setPriority={(item, priority) =>
              void mutate("PATCH", item.id, {
                changes: { priority },
                expected: { priority: item.priority },
              })
            }
          />
        </section>
        <section className="card" aria-labelledby="activity-title">
          <h2 id="activity-title">Activity log</h2>
          <ActivityLog entries={snapshot?.activity ?? []} />
        </section>
      </div>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Board root element is missing.");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
