import path from "node:path";
import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 3456);
const staticDir = path.resolve(process.cwd(), "dist");

const instance = createApp({ staticDir });
if (instance.recoveredCount > 0) {
  console.log(
    `[startup] Recovered ${instance.recoveredCount} in-flight payment(s) from previous run.`,
  );
}

const server = instance.app.listen(port, "127.0.0.1", () => {
  console.log(
    `Fiber Freight Pay prototype listening at http://127.0.0.1:${port} (mode=${instance.service.getPaymentMode()})`,
  );
});

const shutdown = () => {
  server.close(() => {
    instance.close();
    process.exit(0);
  });
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
