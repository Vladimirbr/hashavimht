import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { createApp } from "./app.ts";
import { openLedger } from "./ledger.ts";

function positiveInteger(
  name: string,
  defaultValue: number,
  max = Number.MAX_SAFE_INTEGER,
) {
  const raw = process.env[name];
  if (raw === undefined) return defaultValue;
  const value = Number(raw);
  if (
    !/^\d+$/.test(raw) ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > max
  ) {
    throw new Error(`${name} must be an integer between 1 and ${max}`);
  }
  return value;
}

async function simulateAI(): Promise<void> {
  await setTimeout(100 + Math.floor(Math.random() * 401));
  if (Math.random() < 0.15) throw new Error("Simulated AI failure");
}

try {
  const port = positiveInteger("PORT", 3001, 65_535);
  const limit = positiveInteger("DAILY_QUOTA", 5);
  const configuredPath = process.env.DATABASE_PATH ?? "data/usage.sqlite";
  if (!configuredPath.trim())
    throw new Error("DATABASE_PATH must not be blank");
  const path = resolve(configuredPath);
  mkdirSync(dirname(path), { recursive: true });
  const ledger = openLedger(path);
  const server = createApp({
    ledger,
    limit,
    now: Date.now,
    simulate: simulateAI,
    reportError: (error) => console.error("Metering request failed:", error),
  }).listen(port, "127.0.0.1");
  server.on("listening", () =>
    console.log(`Metering API at http://127.0.0.1:${port}`),
  );
  server.on("error", (error) => {
    ledger.close();
    console.error("Could not start the metering API:", error);
    process.exitCode = 1;
  });
} catch (error) {
  console.error("Could not start the metering API:", error);
  process.exitCode = 1;
}
