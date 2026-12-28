import { Hono } from "hono";
import path from "node:path";
import {
  closeDatabase,
  openDatabase,
  recoverInFlightPayments,
  type AppDatabase,
} from "./db.js";
import {
  FiberTestnetPaymentRail,
  SimulatedPaymentRail,
  type PaymentRail,
} from "./payment-rail.js";
import { createApiRouter, formatErrorResponse } from "./routes.js";
import { FreightPaymentService } from "./service.js";
import { FiberRelayWorker } from "./worker-loop.js";

export interface CreateWorkerAppOptions {
  dbPath?: string;
  carrierRpcUrl?: string;
  jitLspPubkey?: string | null;
  jitLspMultiaddr?: string | null;
  rpcTimeoutMs?: number;
  workerPollIntervalMs?: number;
  startWorkerLoop?: boolean;
  customRails?: Partial<Record<"SIMULATED" | "FIBER_TESTNET", PaymentRail>>;
}

export interface WorkerAppInstance {
  app: Hono;
  db: AppDatabase;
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

  const carrierRpcUrl =
    opts.carrierRpcUrl ??
    (process.env.FIBER_CARRIER_RPC_URL?.trim() || "http://127.0.0.1:8227");

  const jitLspPubkey =
    opts.jitLspPubkey !== undefined
      ? opts.jitLspPubkey
      : process.env.FIBER_JIT_LSP_PUBKEY?.trim() || null;

  const jitLspMultiaddr =
    opts.jitLspMultiaddr !== undefined
      ? opts.jitLspMultiaddr
      : process.env.FIBER_JIT_LSP_MULTIADDR?.trim() || null;

  const db = openDatabase(dbPath);
  const recoveredCount = recoverInFlightPayments(db);

  const simulatedRail =
    opts.customRails?.SIMULATED ?? new SimulatedPaymentRail(db);
  const testnetRail =
    opts.customRails?.FIBER_TESTNET ??
    new FiberTestnetPaymentRail({
      carrierRpcUrl,
      jitLspPubkey,
      jitLspMultiaddr,
      rpcTimeoutMs: opts.rpcTimeoutMs,
    });

  const service = new FreightPaymentService(
    db,
    {
      SIMULATED: simulatedRail,
      FIBER_TESTNET: testnetRail,
    },
    { carrierRpcUrl },
  );

  const worker = new FiberRelayWorker(service, {
    pollIntervalMs:
      opts.workerPollIntervalMs ??
      Number(process.env.WORKER_POLL_INTERVAL_MS ?? 5_000),
  });

  if (opts.startWorkerLoop) {
    worker.start();
  }

  const app = new Hono();
  app.onError((err, c) => formatErrorResponse(err, c));

  app.get("/api/health", (c) => {
    return c.json({
      ok: true,
      mode: service.getPaymentMode(),
      worker: worker.getStatus(),
    });
  });

  app.route("/api", createApiRouter(service, worker));

  return {
    app,
    db,
    service,
    worker,
    recoveredCount,
    close() {
      worker.stop();
      closeDatabase(db);
    },
  };
}
