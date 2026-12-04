import { fileURLToPath } from "node:url";
import { createBoard } from "./board.ts";
import { createBoardApp } from "./http.ts";

const host = "127.0.0.1";
const rawPort = process.env.PORT ?? "5173";
const port = Number(rawPort);
if (
  !/^\d+$/.test(rawPort) ||
  !Number.isInteger(port) ||
  port < 1 ||
  port > 65535
) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

const board = createBoard();
const { app, closeStreams } = createBoardApp(
  board,
  fileURLToPath(new URL("../dist/", import.meta.url)),
);
const server = app.listen(port, host, () =>
  console.log(`Task board at http://${host}:${port}`),
);
const timer = setInterval(board.simulate, 4000);
server.on("error", (error) => {
  clearInterval(timer);
  console.error("Could not start the task board:", error);
  process.exitCode = 1;
});

function stop() {
  clearInterval(timer);
  closeStreams();
  server.close();
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
