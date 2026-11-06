import { buildApp } from "./app";
import { createPool } from "./db";

const pool = createPool();
const app = buildApp({ pool });

pool.on("error", (error) => {
  app.log.error(error, "Unexpected idle database connection error");
});

let closing: Promise<void> | undefined;
function shutdown(): Promise<void> {
  closing ??= app.close().catch((error) => {
    app.log.error(error);
    process.exitCode = 1;
  });
  return closing;
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

async function start() {
  try {
    await pool.query("SELECT 1");
    if (closing) return;
    const port = Number(process.env.PORT ?? 3002);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
    await app.listen({ port, host: process.env.HOST ?? "127.0.0.1" });
  } catch (error) {
    app.log.error(error);
    process.exitCode = 1;
    await shutdown();
  }
}

start();
