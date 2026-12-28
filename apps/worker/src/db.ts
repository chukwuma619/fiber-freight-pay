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
  const envRate = process.env.EUR_TO_TEST_CKB_RATE?.trim();

  db.insert(appSettings)
    .values([
      { key: "payment_mode", value: envMode },
      {
        key: "eur_to_test_ckb_rate",
        value: envRate || DEFAULT_EUR_TO_TEST_CKB_RATE,
      },
    ])
    .onConflictDoNothing()
    .run();

  if (envRate) {
    db.insert(appSettings)
      .values({ key: "eur_to_test_ckb_rate", value: envRate })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: envRate },
      })
      .run();
  }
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
 * - Any payment left RESERVED/IN_FLIGHT WITH a payment hash moves to AWAITING_PAYMENT so the
 *   worker resumes polling the carrier Fiber node without issuing a duplicate invoice.
 * - Any payment left RESERVED/IN_FLIGHT with no payment hash crashed before invoice creation
 *   and moves to FAILED so an invoice can be safely generated.
 * - Existing AWAITING_PAYMENT rows stay untouched and are polled immediately on startup.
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
      if (row.fiberPaymentHash) {
        tx.update(payments)
          .set({
            status: "AWAITING_PAYMENT",
            failureCode: null,
            failureReason: null,
            updatedAt: now,
          })
          .where(eq(payments.id, row.id))
          .run();
        tx.update(shipments)
          .set({ status: "AWAITING_PAYMENT", updatedAt: now })
          .where(eq(shipments.id, row.shipmentId))
          .run();
        appendAuditEvent(
          tx,
          row.shipmentId,
          "PAYMENT_RECOVERED_AWAITING",
          "system",
          "Process restarted while invoice was pending; resumed AWAITING_PAYMENT polling.",
          { paymentId: row.id, paymentHash: row.fiberPaymentHash },
        );
      } else {
        tx.update(payments)
          .set({
            status: "FAILED",
            failureCode: "CRASHED_BEFORE_INVOICE",
            failureReason:
              "Process restarted before the Fiber invoice was created.",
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
          "Process restarted before invoice creation; marked FAILED so a new invoice can be generated.",
          { paymentId: row.id },
        );
      }
    }
    return stuck.length;
  });
}
