import path from "node:path";
import { type DatabaseSync } from "node:sqlite";
import { openDatabase, recoverInFlightPayments } from "./db";
import {
  FiberTestnetPaymentRail,
  SimulatedPaymentRail,
  type PaymentRail,
} from "./payment-rail";
import { FreightPaymentService } from "./service";

export interface RuntimeOptions {
  dbPath?: string;
  forwarderRpcUrl?: string;
  carrierRpcUrl?: string | null;
  rpcTimeoutMs?: number;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  customRails?: Partial<Record<"SIMULATED" | "FIBER_TESTNET", PaymentRail>>;
}

export interface AppRuntime {
  db: DatabaseSync;
  service: FreightPaymentService;
  recoveredCount: number;
  close(): void;
}

declare global {
  var __fiberFreightRuntime: AppRuntime | undefined;
}

export function createRuntime(opts: RuntimeOptions = {}): AppRuntime {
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

  return {
    db,
    service,
    recoveredCount,
    close() {
      db.close();
    },
  };
}

export function getRuntime(): AppRuntime {
  if (!globalThis.__fiberFreightRuntime) {
    const runtime = createRuntime();
    if (runtime.recoveredCount > 0) {
      console.log(
        `[startup] Recovered ${runtime.recoveredCount} in-flight payment(s) from previous run.`,
      );
    }
    globalThis.__fiberFreightRuntime = runtime;
  }
  return globalThis.__fiberFreightRuntime;
}

export function setRuntimeForTesting(runtime: AppRuntime | null): void {
  if (runtime === null) {
    globalThis.__fiberFreightRuntime = undefined;
  } else {
    globalThis.__fiberFreightRuntime = runtime;
  }
}

export async function readJsonBody(
  request: Request,
): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

export function handleRouteError(err: unknown): Response {
  const message = err instanceof Error ? err.message : String(err);
  const isUnique = /UNIQUE constraint failed/i.test(message);
  const isNotFound = /not found/i.test(message);
  const status = isNotFound ? 404 : isUnique ? 409 : 400;
  return Response.json({ error: message }, { status });
}
