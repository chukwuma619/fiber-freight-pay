import express, { type Express } from "express";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase, recoverInFlightPayments } from "./db.js";
import {
  FiberTestnetPaymentRail,
  SimulatedPaymentRail,
  type PaymentRail,
} from "./payment-rail.js";
import { createApiRouter } from "./routes.js";
import { FreightPaymentService } from "./service.js";
import { FiberRelayWorker } from "./worker-loop.js";

export interface CreateWorkerAppOptions {
  dbPath?: string;
  forwarderRpcUrl?: string;
  carrierRpcUrl?: string | null;
  rpcTimeoutMs?: number;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  workerPollIntervalMs?: number;
  startWorkerLoop?: boolean;
  customRails?: Partial<Record<"SIMULATED" | "FIBER_TESTNET", PaymentRail>>;
}

export interface WorkerAppInstance {
  app: Express;
  db: DatabaseSync;
  service: FreightPaymentService;
  worker: FiberRelayWorker;
  recoveredCount: number;
  close(): void;
}

export function createWorkerApp(
  opts: CreateWorkerAppOptions = {},
): WorkerAppInstance {
  const dbPath =
    opts.dbPath ??
    process.env.DB_PATH ??
    path.resolve(process.cwd(), "data/freight-pay.sqlite");

  const forwarderRpcUrl =
    opts.forwarderRpcUrl ??
    process.env.FIBER_FORWARDER_RPC_URL ??
    "http://127.0.0.1:8227";

  const carrierRpcUrl =
    opts.carrierRpcUrl !== undefined
      ? opts.carrierRpcUrl
      : process.env.FIBER_CARRIER_RPC_URL?.trim() || null;

  const db = openDatabase(dbPath);
  const recoveredCount = recoverInFlightPayments(db);

  const simulatedRail =
    opts.customRails?.SIMULATED ?? new SimulatedPaymentRail(db);
  const testnetRail =
    opts.customRails?.FIBER_TESTNET ??
    new FiberTestnetPaymentRail({
      forwarderRpcUrl,
      carrierRpcUrl,
      rpcTimeoutMs: opts.rpcTimeoutMs,
      pollIntervalMs: opts.pollIntervalMs,
      pollTimeoutMs: opts.pollTimeoutMs,
    });

  const service = new FreightPaymentService(
    db,
    {
      SIMULATED: simulatedRail,
      FIBER_TESTNET: testnetRail,
    },
    { forwarderRpcUrl, carrierRpcUrl },
  );

  const worker = new FiberRelayWorker(service, {
    pollIntervalMs:
      opts.workerPollIntervalMs ??
      Number(process.env.WORKER_POLL_INTERVAL_MS ?? 10_000),
  });

  if (opts.startWorkerLoop) {
    worker.start();
  }

  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      mode: service.getPaymentMode(),
      worker: worker.getStatus(),
    });
  });

  app.use("/api", createApiRouter(service, worker));

  return {
    app,
    db,
    service,
    worker,
    recoveredCount,
    close() {
      worker.stop();
      db.close();
    },
  };
}
