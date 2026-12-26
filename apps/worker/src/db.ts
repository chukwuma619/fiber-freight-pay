import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { eq, inArray } from "drizzle-orm";
import {
  drizzle,
  type BetterSQLite3Database,
} from "drizzle-orm/better-sqlite3";
import {
  DEFAULT_EUR_TO_TEST_CKB_RATE,
  type PaymentMode,
} from "@fiber-freight/shared";
import * as schema from "./schema.js";
import { appSettings, auditEvents, payments, shipments } from "./schema.js";

export type AppDatabase = BetterSQLite3Database<typeof schema>;

const sqliteClients = new WeakMap<AppDatabase, Database.Database>();

export const DEFAULT_SIM_BALANCE_SHANNONS = "10000000000"; // 100 Test CKB

export function openDatabase(dbPath: string): AppDatabase {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");

  initSchema(sqlite);

  const db = drizzle(sqlite, { schema });
  sqliteClients.set(db, sqlite);
  seedDefaultSettings(db);
  return db;
}

export function closeDatabase(db: AppDatabase): void {
  sqliteClients.get(db)?.close();
  sqliteClients.delete(db);
}

export function initSchema(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shipments (
      id TEXT PRIMARY KEY,
      reference TEXT NOT NULL UNIQUE,
      forwarder_name TEXT NOT NULL,
      carrier_name TEXT NOT NULL,
      carrier_country TEXT NOT NULL,
      origin TEXT NOT NULL,
      destination TEXT NOT NULL,
      agreed_amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      settlement_amount_shannons TEXT NOT NULL,
      eur_to_test_ckb_rate TEXT NOT NULL,
      carrier_fiber_pubkey TEXT,
      status TEXT NOT NULL,
      dispute_reason TEXT,
      disputed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS delivery_proofs (
      id TEXT PRIMARY KEY,
      shipment_id TEXT NOT NULL UNIQUE REFERENCES shipments(id),
      cmr_number TEXT NOT NULL,
      delivered_at TEXT NOT NULL,
      signed_by TEXT NOT NULL,
      document_hash TEXT,
      notes TEXT,
      recorded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS carrier_invoices (
      id TEXT PRIMARY KEY,
      shipment_id TEXT NOT NULL UNIQUE REFERENCES shipments(id),
      invoice_number TEXT NOT NULL,
      carrier_name TEXT NOT NULL,
      order_reference TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      fiber_payment_request TEXT,
      match_status TEXT NOT NULL,
      mismatch_reasons_json TEXT NOT NULL,
      approved INTEGER NOT NULL DEFAULT 0,
      approved_by TEXT,
      approved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      shipment_id TEXT NOT NULL REFERENCES shipments(id),
      invoice_id TEXT NOT NULL REFERENCES carrier_invoices(id),
      mode TEXT NOT NULL,
      commercial_amount_cents INTEGER NOT NULL,
      commercial_currency TEXT NOT NULL,
      settlement_asset_label TEXT NOT NULL,
      settlement_amount_shannons TEXT NOT NULL,
      status TEXT NOT NULL,
      fiber_payment_hash TEXT,
      fiber_payment_preimage TEXT,
      fiber_invoice_address TEXT,
      fiber_fee_shannons TEXT,
      failure_code TEXT,
      failure_reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      settled_at TEXT,
      reconciled_at TEXT
    );

    -- Enforce at most ONE active, uncertain, or succeeded payment per shipment
    -- across concurrent requests, retries, and process restarts.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_payment_per_shipment
      ON payments(shipment_id)
      WHERE status IN ('RESERVED', 'IN_FLIGHT', 'UNCERTAIN', 'SUCCEEDED');

    CREATE TABLE IF NOT EXISTS simulated_fiber_payments (
      payment_hash TEXT PRIMARY KEY,
      payment_preimage TEXT NOT NULL,
      amount_shannons TEXT NOT NULL,
      status TEXT NOT NULL,
      resolved_status TEXT NOT NULL,
      fee_shannons TEXT NOT NULL,
      failed_error TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shipment_id TEXT NOT NULL REFERENCES shipments(id),
      event_type TEXT NOT NULL,
      actor TEXT NOT NULL,
      summary TEXT NOT NULL,
      details_json TEXT,
      created_at TEXT NOT NULL
    );
  `);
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
