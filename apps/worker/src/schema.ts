import { sql } from "drizzle-orm";
import {
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const shipments = sqliteTable("shipments", {
  id: text("id").primaryKey(),
  reference: text("reference").notNull().unique(),
  forwarderName: text("forwarder_name").notNull(),
  carrierName: text("carrier_name").notNull(),
  carrierCountry: text("carrier_country").notNull(),
  origin: text("origin").notNull(),
  destination: text("destination").notNull(),
  agreedAmountCents: integer("agreed_amount_cents").notNull(),
  currency: text("currency").notNull(),
  settlementAmountShannons: text("settlement_amount_shannons").notNull(),
  eurToTestCkbRate: text("eur_to_test_ckb_rate").notNull(),
  carrierFiberPubkey: text("carrier_fiber_pubkey"),
  status: text("status").notNull(),
  disputeReason: text("dispute_reason"),
  disputedAt: text("disputed_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const deliveryProofs = sqliteTable("delivery_proofs", {
  id: text("id").primaryKey(),
  shipmentId: text("shipment_id")
    .notNull()
    .unique()
    .references(() => shipments.id),
  cmrNumber: text("cmr_number").notNull(),
  deliveredAt: text("delivered_at").notNull(),
  signedBy: text("signed_by").notNull(),
  documentHash: text("document_hash"),
  notes: text("notes"),
  recordedAt: text("recorded_at").notNull(),
});

export const carrierInvoices = sqliteTable("carrier_invoices", {
  id: text("id").primaryKey(),
  shipmentId: text("shipment_id")
    .notNull()
    .unique()
    .references(() => shipments.id),
  invoiceNumber: text("invoice_number").notNull(),
  carrierName: text("carrier_name").notNull(),
  orderReference: text("order_reference").notNull(),
  amountCents: integer("amount_cents").notNull(),
  currency: text("currency").notNull(),
  fiberPaymentRequest: text("fiber_payment_request"),
  matchStatus: text("match_status").notNull(),
  mismatchReasonsJson: text("mismatch_reasons_json").notNull(),
  approved: integer("approved").notNull().default(0),
  approvedBy: text("approved_by"),
  approvedAt: text("approved_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const payments = sqliteTable(
  "payments",
  {
    id: text("id").primaryKey(),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => carrierInvoices.id),
    mode: text("mode").notNull(),
    commercialAmountCents: integer("commercial_amount_cents").notNull(),
    commercialCurrency: text("commercial_currency").notNull(),
    settlementAssetLabel: text("settlement_asset_label").notNull(),
    settlementAmountShannons: text("settlement_amount_shannons").notNull(),
    status: text("status").notNull(),
    fiberPaymentHash: text("fiber_payment_hash"),
    fiberPaymentPreimage: text("fiber_payment_preimage"),
    fiberInvoiceAddress: text("fiber_invoice_address"),
    fiberFeeShannons: text("fiber_fee_shannons"),
    failureCode: text("failure_code"),
    failureReason: text("failure_reason"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    settledAt: text("settled_at"),
    reconciledAt: text("reconciled_at"),
  },
  (table) => [
    uniqueIndex("idx_one_active_payment_per_shipment")
      .on(table.shipmentId)
      .where(
        sql`${table.status} IN ('RESERVED', 'AWAITING_PAYMENT', 'IN_FLIGHT', 'UNCERTAIN', 'SUCCEEDED')`,
      ),
  ],
);

export const simulatedFiberPayments = sqliteTable("simulated_fiber_payments", {
  paymentHash: text("payment_hash").primaryKey(),
  paymentPreimage: text("payment_preimage").notNull(),
  amountShannons: text("amount_shannons").notNull(),
  status: text("status").notNull(),
  resolvedStatus: text("resolved_status").notNull(),
  feeShannons: text("fee_shannons").notNull(),
  failedError: text("failed_error"),
  createdAt: text("created_at").notNull(),
});

export const auditEvents = sqliteTable("audit_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shipmentId: text("shipment_id")
    .notNull()
    .references(() => shipments.id),
  eventType: text("event_type").notNull(),
  actor: text("actor").notNull(),
  summary: text("summary").notNull(),
  detailsJson: text("details_json"),
  createdAt: text("created_at").notNull(),
});

export type ShipmentRow = typeof shipments.$inferSelect;
export type DeliveryProofRow = typeof deliveryProofs.$inferSelect;
export type CarrierInvoiceRow = typeof carrierInvoices.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;
export type SimulatedFiberPaymentRow =
  typeof simulatedFiberPayments.$inferSelect;
export type AuditEventRow = typeof auditEvents.$inferSelect;
