import { type ShipmentDTO } from "@fiber-freight/shared";

export const ACCOUNTANT_CSV_HEADERS = [
  "shipment_id",
  "order_reference",
  "forwarder_name",
  "carrier_name",
  "carrier_country",
  "origin",
  "destination",
  "commercial_amount",
  "commercial_currency",
  "invoice_number",
  "invoice_match_status",
  "invoice_approved",
  "approved_by",
  "approved_at",
  "cmr_number",
  "delivered_at",
  "pod_signed_by",
  "pod_document_hash",
  "dispute_status",
  "payment_id",
  "payment_mode",
  "payment_status",
  "settlement_asset",
  "settlement_amount_ckb",
  "settlement_amount_shannons",
  "fiber_fee_shannons",
  "fiber_payment_hash",
  "fiber_payment_preimage",
  "payment_created_at",
  "payment_settled_at",
  "reconciliation_note",
] as const;

/**
 * RFC-4180 CSV cell escaping with spreadsheet formula-injection neutralization.
 * Leading '=', '+', '-', '@', '\t', '\r' are prefixed with a single quote.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (str.length > 0 && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function shipmentToCsvRow(s: ShipmentDTO): string {
  const p = s.latestPayment;
  const disputeStatus = s.status === "DISPUTED"
    ? `DISPUTED: ${s.disputeReason ?? ""}`
    : "NONE";

  let reconciliationNote = "";
  if (p?.status === "SUCCEEDED") {
    reconciliationNote = p.reconciledAt
      ? `Reconciled as settled at ${p.reconciledAt} (${p.mode})`
      : `Settled (${p.mode})`;
  } else if (p?.status === "AWAITING_PAYMENT") {
    reconciliationNote =
      "Fiber invoice issued — awaiting payment via Fiber Studio";
  } else if (p?.status === "UNCERTAIN") {
    reconciliationNote = p.failureReason || "Uncertain payment timeout — reconcile before retrying";
  } else if (p?.status === "FAILED") {
    reconciliationNote = p.failureReason || p.failureCode || "Payment failed";
  } else if (s.blockingReasons.length > 0) {
    reconciliationNote = `Blocked: ${s.blockingReasons.join("; ")}`;
  }

  const values: Array<string | number | boolean | null | undefined> = [
    s.id,
    s.reference,
    s.forwarderName,
    s.carrierName,
    s.carrierCountry,
    s.origin,
    s.destination,
    (s.agreedAmountCents / 100).toFixed(2),
    s.currency,
    s.invoice?.invoiceNumber ?? "",
    s.invoice?.matchStatus ?? "MISSING",
    s.invoice ? (s.invoice.approved ? "YES" : "NO") : "NO",
    s.invoice?.approvedBy ?? "",
    s.invoice?.approvedAt ?? "",
    s.deliveryProof?.cmrNumber ?? "",
    s.deliveryProof?.deliveredAt ?? "",
    s.deliveryProof?.signedBy ?? "",
    s.deliveryProof?.documentHash ?? "",
    disputeStatus,
    p?.id ?? "",
    p?.mode ?? "",
    p?.status ?? "UNPAID",
    p?.settlementAssetLabel ?? "",
    p?.settlementAmountCkb ?? s.settlementAmountCkb,
    p?.settlementAmountShannons ?? s.settlementAmountShannons,
    p?.fiberFeeShannons ?? "",
    p?.fiberPaymentHash ?? "",
    p?.fiberPaymentPreimage ?? "",
    p?.createdAt ?? "",
    p?.settledAt ?? "",
    reconciliationNote,
  ];

  return values.map(escapeCsvCell).join(",");
}

export function buildAccountantCsv(shipments: ShipmentDTO[]): string {
  const headerLine = ACCOUNTANT_CSV_HEADERS.join(",");
  const rows = shipments.map(shipmentToCsvRow);
  // UTF-8 BOM for smooth import into Excel and European accounting software
  return `\uFEFF${[headerLine, ...rows].join("\r\n")}\r\n`;
}
