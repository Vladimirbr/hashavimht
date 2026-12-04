import { useEffect, useReducer, useRef, useState } from "react";
import { boardReducer, emptyBoard, type BoardProblem } from "./client-state.ts";
import type { BoardSnapshot } from "./contracts.ts";

function isSnapshot(value: unknown): value is BoardSnapshot {
  return (
    value !== null &&
    typeof value === "object" &&
    "instanceId" in value &&
    typeof value.instanceId === "string" &&
    "revision" in value &&
    typeof value.revision === "number" &&
    Number.isSafeInteger(value.revision) &&
    "tasks" in value &&
    Array.isArray(value.tasks) &&
    "activity" in value &&
    Array.isArray(value.activity)
  );
}

export function useBoard() {
  const [state, dispatch] = useReducer(boardReducer, emptyBoard);
  const [streamKey, setStreamKey] = useState(0);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<BoardProblem | null>(null);
  const generation = useRef(0);
  const instance = useRef<string | null>(null);
  const streamReady = useRef(false);
  const activeMutation = useRef<symbol | null>(null);

  useEffect(() => {
    const current = ++generation.current;
    const source = new EventSource("/api/events");
    function receive(
      type: "initial" | "snapshot",
      event: MessageEvent<string>,
    ) {
      if (generation.current !== current) return;
      let snapshot: unknown;
      try {
        snapshot = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!isSnapshot(snapshot)) return;
      if (type === "initial") {
        streamReady.current = true;
        if (snapshot.instanceId !== instance.current) {
          instance.current = snapshot.instanceId;
          activeMutation.current = null;
          setPending(false);
          setProblem(null);
        }
      }
      dispatch({ type, snapshot });
    }
    source.addEventListener("snapshot", (event) => receive("initial", event));
    source.addEventListener("update", (event) => receive("snapshot", event));
    source.onerror = () => {
      if (generation.current !== current) return;
      streamReady.current = false;
      dispatch({ type: "disconnect" });
    };
    return () => {
      generation.current++;
      streamReady.current = false;
      source.close();
    };
  }, [streamKey]);

  function reconnect() {
    generation.current++;
    streamReady.current = false;
    dispatch({ type: "disconnect" });
    setStreamKey((key) => key + 1);
  }

  async function mutate(
    method: "POST" | "PATCH" | "DELETE",
    taskId: string | null,
    body?: unknown,
    fromEditor = false,
  ) {
    const startingInstance = state.snapshot?.instanceId;
    if (
      !startingInstance ||
      startingInstance !== instance.current ||
      !streamReady.current ||
      activeMutation.current
    )
      return false;
    const token = Symbol();
    activeMutation.current = token;
    setPending(true);
    setProblem(null);
    const isCurrent = () =>
      activeMutation.current === token && instance.current === startingInstance;
    const mutationProblem = (message: string): BoardProblem =>
      taskId === null
        ? { scope: "board", message }
        : { scope: fromEditor ? "editor" : "inline", taskId, message };

    try {
      const path =
        taskId === null
          ? "/api/tasks"
          : `/api/tasks/${encodeURIComponent(taskId)}`;
      const response = await fetch(path, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-Board-Instance": startingInstance,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(6000),
      });
      const data = await response.json();
      if (!isCurrent()) return false;
      if (
        response.ok &&
        isSnapshot(data) &&
        data.instanceId === startingInstance
      ) {
        dispatch({ type: "snapshot", snapshot: data });
        return true;
      }
      if (isSnapshot(data?.snapshot))
        dispatch({ type: "snapshot", snapshot: data.snapshot });
      switch (data?.error) {
        case "field_conflict":
          setProblem(
            mutationProblem(
              "A field you changed was updated elsewhere. Check the current values before saving again.",
            ),
          );
          break;
        case "task_missing":
          setProblem({ scope: "board", message: "That task was deleted." });
          break;
        case "board_restarted":
          setProblem({
            scope: "board",
            message: "The server restarted. Reconnecting to the board.",
          });
          reconnect();
          break;
        case "invalid_task":
        case "invalid_request":
          setProblem(mutationProblem("The server rejected these task values."));
          break;
        default:
          throw new Error("Unexpected mutation response");
      }
    } catch {
      if (isCurrent()) {
        setProblem({
          scope: "board",
          message:
            "Could not confirm the change. Check the refreshed board before retrying.",
        });
        reconnect();
      }
    } finally {
      if (isCurrent()) {
        activeMutation.current = null;
        setPending(false);
      }
    }
    return false;
  }

  return {
    state,
    pending,
    problem,
    mutate,
    select(id: string) {
      if (activeMutation.current) return;
      setProblem(null);
      dispatch({ type: "select", id });
    },
    dismissProblem: () => setProblem(null),
  };
}
