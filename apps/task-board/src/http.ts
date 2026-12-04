import express, { type ErrorRequestHandler, type Response } from "express";
import type { Board } from "./board.ts";
import type { BoardSnapshot } from "./contracts.ts";

export function createBoardApp(board: Board, staticDir?: string) {
  const app = express();
  app.disable("x-powered-by");
  const streams = new Set<Response>();

  app.get("/api/events", (_request, response) => {
    response.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
    });
    response.flushHeaders();
    streams.add(response);
    const send = (event: "snapshot" | "update", snapshot: BoardSnapshot) => {
      if (!response.destroyed && !response.writableEnded) {
        response.write(
          `event: ${event}\ndata: ${JSON.stringify(snapshot)}\n\n`,
        );
      }
    };
    const unsubscribe = board.subscribe((snapshot) => send("update", snapshot));
    response.on("close", () => {
      unsubscribe();
      streams.delete(response);
    });
    send("snapshot", board.getSnapshot());
  });

  const edits = express.Router();
  edits.use(
    express.json({
      limit: "16kb",
      verify(_request, _response, body, encoding) {
        if (encoding !== "utf-8") {
          throw Object.assign(new Error("JSON must use UTF-8"), {
            type: "charset.unsupported",
          });
        }
        try {
          new TextDecoder("utf-8", { fatal: true }).decode(body);
        } catch {
          throw Object.assign(new Error("Malformed UTF-8"), {
            type: "entity.parse.failed",
          });
        }
      },
    }),
  );
  edits.use((request, response, next) => {
    const instance = request.get("X-Board-Instance");
    if (!instance) {
      response.status(400).json({ error: "instance_required" });
    } else if (instance !== board.getSnapshot().instanceId) {
      response.status(409).json({ error: "board_restarted" });
    } else {
      next();
    }
  });

  function sendResult(
    response: Response,
    result: ReturnType<Board["patch"]>,
    success = 200,
  ) {
    const snapshot = board.getSnapshot();
    switch (result.kind) {
      case "ok":
        response.status(success).json(snapshot);
        break;
      case "invalid":
        response.status(400).json({ error: "invalid_task" });
        break;
      case "missing":
        response.status(404).json({ error: "task_missing", snapshot });
        break;
      case "conflict":
        response
          .status(409)
          .json({ error: "field_conflict", fields: result.fields, snapshot });
        break;
    }
  }

  edits.post("/", (request, response) =>
    sendResult(response, board.create(request.body), 201),
  );
  edits.patch("/:id", (request, response) =>
    sendResult(response, board.patch(request.params.id, request.body)),
  );
  edits.delete("/:id", (request, response) =>
    sendResult(response, board.remove(request.params.id)),
  );
  app.use("/api/tasks", edits);
  app.use("/api", (_request, response) => {
    response.status(404).json({ error: "not_found" });
  });
  if (staticDir) app.use(express.static(staticDir));

  const handleError: ErrorRequestHandler = (
    error: unknown,
    _request,
    response,
    next,
  ) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    if (error && typeof error === "object" && "type" in error) {
      if (error.type === "charset.unsupported") {
        response.status(415).json({ error: "unsupported_charset" });
        return;
      }
      if (error.type === "entity.parse.failed") {
        response.status(400).json({ error: "invalid_request" });
        return;
      }
    }
    if (
      error &&
      typeof error === "object" &&
      "status" in error &&
      typeof error.status === "number" &&
      error.status >= 400 &&
      error.status < 500
    ) {
      response.status(error.status).json({ error: "invalid_request" });
      return;
    }
    console.error("Task board request failed:", error);
    response.status(500).json({ error: "internal_error" });
  };
  app.use(handleError);
  return {
    app,
    closeStreams() {
      for (const response of streams) response.end();
    },
  };
}
