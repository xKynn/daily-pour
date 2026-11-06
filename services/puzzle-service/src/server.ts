import { buildApp } from "./app";

const app = buildApp();

let closing: Promise<void> | undefined;
function shutdown() {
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
    const port = Number(process.env.PORT ?? 3001);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
    await app.listen({ port, host: process.env.HOST ?? "127.0.0.1" });
  } catch (error) {
    app.log.error(error);
    process.exitCode = 1;
    await shutdown();
  }
}

start();
