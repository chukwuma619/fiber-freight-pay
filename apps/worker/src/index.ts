import { serve } from "@hono/node-server";
import { createWorkerApp } from "./app.js";

const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.WORKER_PORT ?? process.env.PORT ?? 4000);
const workerPollIntervalMs = Number(
  process.env.WORKER_POLL_INTERVAL_MS ?? 10_000,
);

const instance = createWorkerApp({
  startWorkerLoop: true,
  workerPollIntervalMs,
});

if (instance.recoveredCount > 0) {
  console.log(
    `[startup] Recovered ${instance.recoveredCount} in-flight payment(s) from previous run.`,
  );
}

const server = serve(
  {
    fetch: instance.app.fetch,
    hostname: host,
    port,
  },
  (info) => {
    console.log(
      `Fiber Freight worker (Hono + Drizzle) listening at http://${host}:${info.port} (mode=${instance.service.getPaymentMode()}, pollIntervalMs=${workerPollIntervalMs})`,
    );
  },
);

const shutdown = () => {
  instance.worker.stop();
  server.close(() => {
    instance.close();
    process.exit(0);
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
