import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { eq, inArray } from "drizzle-orm";
import {
  drizzle,
  type BetterSQLite3Database,
} from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import {
  DEFAULT_EUR_TO_TEST_CKB_RATE,
  type PaymentMode,
} from "@fiber-freight/shared";
import * as schema from "./schema.js";
import { appSettings, auditEvents, payments, shipments } from "./schema.js";

export type AppDatabase = BetterSQLite3Database<typeof schema>;

const sqliteClients = new WeakMap<AppDatabase, Database.Database>();

const MIGRATIONS_FOLDER = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../drizzle",
);

export const DEFAULT_SIM_BALANCE_SHANNONS = "10000000000"; // 100 Test CKB

export function openDatabase(dbPath: string): AppDatabase {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");

  const db = drizzle(sqlite, { schema });
  sqliteClients.set(db, sqlite);

  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  seedDefaultSettings(db);
  return db;
}

export function closeDatabase(db: AppDatabase): void {
  sqliteClients.get(db)?.close();
  sqliteClients.delete(db);
}

function seedDefaultSettings(db: AppDatabase): void {
  const envMode: PaymentMode =
    process.env.PAYMENT_MODE === "FIBER_TESTNET" ? "FIBER_TESTNET" : "SIMULATED";

  db.insert(appSettings)
    .values([
      { key: "payment_mode", value: envMode },
      {
        key: "eur_to_test_ckb_rate",
        value:
          process.env.EUR_TO_TEST_CKB_RATE?.trim() ||
          DEFAULT_EUR_TO_TEST_CKB_RATE,
      },
      { key: "sim_balance_shannons", value: DEFAULT_SIM_BALANCE_SHANNONS },
      { key: "sim_timeout_next", value: "0" },
      { key: "sim_timeout_outcome", value: "Success" },
    ])
    .onConflictDoNothing()
    .run();
}

export function withImmediateTransaction<T>(
  db: AppDatabase,
  fn: (tx: AppDatabase) => T,
): T {
  return db.transaction((tx) => fn(tx as unknown as AppDatabase), {
    behavior: "immediate",
  });
}

export function getSetting(
  db: AppDatabase,
  key: string,
  fallback = "",
): string {
  const row = db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .get();
  return row ? row.value : fallback;
}

export function setSetting(db: AppDatabase, key: string, value: string): void {
  db.insert(appSettings)
    .values({ key, value })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value },
    })
    .run();
}

export function appendAuditEvent(
  db: AppDatabase,
  shipmentId: string,
  eventType: string,
  actor: string,
  summary: string,
  details?: Record<string, unknown> | null,
): void {
  db.insert(auditEvents)
    .values({
      shipmentId,
      eventType,
      actor,
      summary,
      detailsJson: details ? JSON.stringify(details) : null,
      createdAt: new Date().toISOString(),
    })
    .run();
}

/**
 * Startup crash recovery:
 * - Any payment left IN_FLIGHT (or RESERVED with a payment hash) moves to UNCERTAIN so it
 *   MUST be reconciled before any retry (preventing double spends across restarts).
 * - Any payment left RESERVED with no payment hash crashed before dispatch and moves to FAILED.
 */
export function recoverInFlightPayments(db: AppDatabase): number {
  const now = new Date().toISOString();
  return withImmediateTransaction(db, (tx) => {
    const stuck = tx
      .select({
        id: payments.id,
        shipmentId: payments.shipmentId,
        status: payments.status,
        fiberPaymentHash: payments.fiberPaymentHash,
      })
      .from(payments)
      .where(inArray(payments.status, ["RESERVED", "IN_FLIGHT"]))
      .all();

    for (const row of stuck) {
      if (row.status === "IN_FLIGHT" || row.fiberPaymentHash) {
        tx.update(payments)
          .set({
            status: "UNCERTAIN",
            failureCode: "RESTART_IN_FLIGHT",
            failureReason:
              "Process restarted while payment was in flight; reconcile before retrying.",
            updatedAt: now,
          })
          .where(eq(payments.id, row.id))
          .run();
        tx.update(shipments)
          .set({ status: "PAYMENT_UNCERTAIN", updatedAt: now })
          .where(eq(shipments.id, row.shipmentId))
          .run();
        appendAuditEvent(
          tx,
          row.shipmentId,
          "PAYMENT_RECOVERED_UNCERTAIN",
          "system",
          "Process restarted while payment was in flight; marked UNCERTAIN pending reconciliation.",
          { paymentId: row.id, paymentHash: row.fiberPaymentHash },
        );
      } else {
        tx.update(payments)
          .set({
            status: "FAILED",
            failureCode: "CRASHED_BEFORE_DISPATCH",
            failureReason:
              "Process restarted before payment was dispatched to Fiber.",
            updatedAt: now,
          })
          .where(eq(payments.id, row.id))
          .run();
        tx.update(shipments)
          .set({ status: "PAYMENT_FAILED", updatedAt: now })
          .where(eq(shipments.id, row.shipmentId))
          .run();
        appendAuditEvent(
          tx,
          row.shipmentId,
          "PAYMENT_RECOVERED_FAILED",
          "system",
          "Process restarted before payment dispatch; marked FAILED so it can be safely retried.",
          { paymentId: row.id },
        );
      }
    }
    return stuck.length;
  });
}
