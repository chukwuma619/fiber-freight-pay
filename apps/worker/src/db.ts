import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_EUR_TO_TEST_CKB_RATE, type PaymentMode } from "@fiber-freight/shared";

export const DEFAULT_SIM_BALANCE_SHANNONS = "10000000000"; // 100 Test CKB

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);
  initSchema(db);
  return db;
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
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

  const insertSetting = db.prepare(
    `INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)`,
  );
  const envMode: PaymentMode =
    process.env.PAYMENT_MODE === "FIBER_TESTNET" ? "FIBER_TESTNET" : "SIMULATED";
  insertSetting.run("payment_mode", envMode);
  insertSetting.run(
    "eur_to_test_ckb_rate",
    process.env.EUR_TO_TEST_CKB_RATE?.trim() || DEFAULT_EUR_TO_TEST_CKB_RATE,
  );
  insertSetting.run("sim_balance_shannons", DEFAULT_SIM_BALANCE_SHANNONS);
  insertSetting.run("sim_timeout_next", "0");
  insertSetting.run("sim_timeout_outcome", "Success");
}

export function withImmediateTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore rollback failure after aborted transaction
    }
    throw err;
  }
}

export function getSetting(db: DatabaseSync, key: string, fallback = ""): string {
  const row = db
    .prepare(`SELECT value FROM app_settings WHERE key = ?`)
    .get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
}

export function appendAuditEvent(
  db: DatabaseSync,
  shipmentId: string,
  eventType: string,
  actor: string,
  summary: string,
  details?: Record<string, unknown> | null,
): void {
  db.prepare(
    `INSERT INTO audit_events (shipment_id, event_type, actor, summary, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    shipmentId,
    eventType,
    actor,
    summary,
    details ? JSON.stringify(details) : null,
    new Date().toISOString(),
  );
}

/**
 * Startup crash recovery:
 * - Any payment left IN_FLIGHT (or RESERVED with a payment hash) moves to UNCERTAIN so it
 *   MUST be reconciled before any retry (preventing double spends across restarts).
 * - Any payment left RESERVED with no payment hash crashed before dispatch and moves to FAILED.
 */
export function recoverInFlightPayments(db: DatabaseSync): number {
  const now = new Date().toISOString();
  return withImmediateTransaction(db, () => {
    const stuck = db
      .prepare(
        `SELECT id, shipment_id, status, fiber_payment_hash
         FROM payments
         WHERE status IN ('RESERVED', 'IN_FLIGHT')`,
      )
      .all() as Array<{
      id: string;
      shipment_id: string;
      status: string;
      fiber_payment_hash: string | null;
    }>;

    for (const row of stuck) {
      if (row.status === "IN_FLIGHT" || row.fiber_payment_hash) {
        db.prepare(
          `UPDATE payments
           SET status = 'UNCERTAIN',
               failure_code = 'RESTART_IN_FLIGHT',
               failure_reason = 'Process restarted while payment was in flight; reconcile before retrying.',
               updated_at = ?
           WHERE id = ?`,
        ).run(now, row.id);
        db.prepare(
          `UPDATE shipments SET status = 'PAYMENT_UNCERTAIN', updated_at = ? WHERE id = ?`,
        ).run(now, row.shipment_id);
        appendAuditEvent(
          db,
          row.shipment_id,
          "PAYMENT_RECOVERED_UNCERTAIN",
          "system",
          "Process restarted while payment was in flight; marked UNCERTAIN pending reconciliation.",
          { paymentId: row.id, paymentHash: row.fiber_payment_hash },
        );
      } else {
        db.prepare(
          `UPDATE payments
           SET status = 'FAILED',
               failure_code = 'CRASHED_BEFORE_DISPATCH',
               failure_reason = 'Process restarted before payment was dispatched to Fiber.',
               updated_at = ?
           WHERE id = ?`,
        ).run(now, row.id);
        db.prepare(
          `UPDATE shipments SET status = 'PAYMENT_FAILED', updated_at = ? WHERE id = ?`,
        ).run(now, row.shipment_id);
        appendAuditEvent(
          db,
          row.shipment_id,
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
