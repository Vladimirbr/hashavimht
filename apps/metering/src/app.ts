import { createHash } from "node:crypto";
import express, { type ErrorRequestHandler, type Response } from "express";
import type { Ledger, Outcome } from "./ledger.ts";

type Dependencies = {
  ledger: Ledger;
  limit: number;
  now: () => number;
  simulate: (prompt: string) => Promise<void>;
  reportError: (error: unknown) => void;
};

const userIdPattern = /^[a-zA-Z0-9_-]{1,64}$/;
const keyPattern = /^[a-zA-Z0-9._:-]{1,128}$/;

function sendOutcome(response: Response, requestId: string, outcome: Outcome) {
  if (outcome === "failed") {
    response.status(502).json({ error: "ai_failed", requestId });
    return;
  }
  response.json({ requestId, answer: "Simulated AI response" });
}

export function createApp({
  ledger,
  limit,
  now,
  simulate,
  reportError,
}: Dependencies) {
  const app = express();
  app.disable("x-powered-by");

  function storageUnavailable(
    response: Response,
    error: unknown,
    requestId?: string,
  ) {
    reportError(error);
    response.status(503).json({ error: "storage_unavailable", requestId });
  }

  app.get("/users/:userId/usage", (request, response) => {
    const { userId } = request.params;
    if (!userIdPattern.test(userId)) {
      response.status(400).json({ error: "invalid_user_id" });
      return;
    }
    try {
      response.json(ledger.getUsage(userId, limit, now));
    } catch (error) {
      storageUnavailable(response, error);
    }
  });

  app.post(
    "/users/:userId/ai-requests",
    express.json({
      limit: "32kb",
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
    async (request, response) => {
      const { userId } = request.params;
      if (!userIdPattern.test(userId)) {
        response.status(400).json({ error: "invalid_user_id" });
        return;
      }
      const prompt: unknown = request.body?.prompt;
      if (
        typeof prompt !== "string" ||
        prompt.length > 4000 ||
        prompt.trim().length === 0 ||
        !prompt.isWellFormed()
      ) {
        response.status(400).json({ error: "invalid_prompt" });
        return;
      }
      const value = request.get("Idempotency-Key");
      if (value !== undefined && !keyPattern.test(value)) {
        response.status(400).json({ error: "invalid_idempotency_key" });
        return;
      }
      const key =
        value === undefined
          ? undefined
          : {
              value,
              hash: createHash("sha256").update(prompt).digest("hex"),
            };

      let admission;
      try {
        admission = ledger.admit(userId, limit, now, key);
      } catch (error) {
        storageUnavailable(response, error);
        return;
      }
      if (admission.kind === "quota_exceeded") {
        response.set("Retry-After", String(admission.retryAfter));
        response
          .status(429)
          .json({ error: "quota_exceeded", ...admission.usage });
        return;
      }
      if (admission.kind === "key_conflict") {
        response.status(409).json({ error: "idempotency_conflict" });
        return;
      }

      const { requestId } = admission;
      if (admission.kind === "existing") {
        if (admission.status === "pending") {
          response.status(409).json({ error: "request_unresolved", requestId });
          return;
        }
        sendOutcome(response, requestId, admission.status);
        return;
      }

      let outcome: Outcome;
      try {
        await simulate(prompt);
        outcome = "succeeded";
      } catch {
        outcome = "failed";
      }
      try {
        ledger.finish(requestId, outcome);
      } catch (error) {
        storageUnavailable(response, error, requestId);
        return;
      }
      sendOutcome(response, requestId, outcome);
    },
  );

  const handleRequestError: ErrorRequestHandler = (
    error: unknown,
    _request,
    response,
    next,
  ) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    if (error instanceof URIError) {
      response.status(400).json({ error: "invalid_user_id" });
      return;
    }
    if (error && typeof error === "object" && "type" in error) {
      if (error.type === "charset.unsupported") {
        response.status(415).json({ error: "unsupported_charset" });
        return;
      }
      if (error.type === "entity.too.large") {
        response.status(413).json({ error: "payload_too_large" });
        return;
      }
      if (error.type === "entity.parse.failed") {
        response.status(400).json({ error: "invalid_json" });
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
    reportError(error);
    response.status(500).json({ error: "internal_error" });
  };
  app.use(handleRequestError);
  return app;
}
