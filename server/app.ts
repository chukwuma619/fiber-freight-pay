import express, { type Express } from "express";
import fs from "node:fs";
import path from "node:path";
import { type DatabaseSync } from "node:sqlite";
import { openDatabase, recoverInFlightPayments } from "./db.js";
import {
  FiberTestnetPaymentRail,
  SimulatedPaymentRail,
  type PaymentRail,
} from "./payment-rail.js";
import { createApiRouter } from "./routes.js";
import { FreightPaymentService } from "./service.js";

export interface CreateAppOptions {
  dbPath?: string;
  forwarderRpcUrl?: string;
  carrierRpcUrl?: string | null;
  rpcTimeoutMs?: number;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  staticDir?: string;
  customRails?: Partial<Record<"SIMULATED" | "FIBER_TESTNET", PaymentRail>>;
}

export interface AppInstance {
  app: Express;
  db: DatabaseSync;
  service: FreightPaymentService;
  recoveredCount: number;
  close(): void;
}

export function createApp(opts: CreateAppOptions = {}): AppInstance {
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

  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, mode: service.getPaymentMode() });
  });
  app.use("/api", createApiRouter(service));

  const staticDir = opts.staticDir ?? path.resolve(process.cwd(), "dist");
  if (fs.existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(staticDir, "index.html"));
    });
  }

  return {
    app,
    db,
    service,
    recoveredCount,
    close() {
      db.close();
    },
  };
}
