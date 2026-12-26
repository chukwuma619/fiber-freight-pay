export const CKB_TESTNET_CHAIN_HASH =
  "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";

export const CKB_MAINNET_CHAIN_HASH =
  "0x92b197aa1fba0f63633922c61c92375c9c074a93e85963554f5499fe1450d0e5";

export const SHANNONS_PER_CKB = 100_000_000n;

export const DEFAULT_EUR_TO_TEST_CKB_RATE = "0.01";

export type PaymentMode = "SIMULATED" | "FIBER_TESTNET";

export type ShipmentStatus =
  | "REGISTERED"
  | "DELIVERED"
  | "DISPUTED"
  | "PAYMENT_UNCERTAIN"
  | "PAYMENT_FAILED"
  | "PAID";

export type InvoiceMatchStatus = "MATCHED" | "MISMATCHED";

export type PaymentStatus =
  | "RESERVED"
  | "IN_FLIGHT"
  | "UNCERTAIN"
  | "SUCCEEDED"
  | "FAILED";

export interface DeliveryProofDTO {
  id: string;
  shipmentId: string;
  cmrNumber: string;
  deliveredAt: string;
  signedBy: string;
  documentHash: string | null;
  notes: string | null;
  recordedAt: string;
}

export interface CarrierInvoiceDTO {
  id: string;
  shipmentId: string;
  invoiceNumber: string;
  carrierName: string;
  orderReference: string;
  amountCents: number;
  currency: string;
  fiberPaymentRequest: string | null;
  matchStatus: InvoiceMatchStatus;
  mismatchReasons: string[];
  approved: boolean;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentDTO {
  id: string;
  shipmentId: string;
  invoiceId: string;
  mode: PaymentMode;
  commercialAmountCents: number;
  commercialCurrency: string;
  settlementAssetLabel: string;
  settlementAmountShannons: string;
  settlementAmountCkb: string;
  status: PaymentStatus;
  fiberPaymentHash: string | null;
  fiberPaymentPreimage: string | null;
  fiberInvoiceAddress: string | null;
  fiberFeeShannons: string | null;
  failureCode: string | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
  settledAt: string | null;
  reconciledAt: string | null;
}

export interface AuditEventDTO {
  id: number;
  shipmentId: string;
  eventType: string;
  actor: string;
  summary: string;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface ShipmentDTO {
  id: string;
  reference: string;
  forwarderName: string;
  carrierName: string;
  carrierCountry: string;
  origin: string;
  destination: string;
  agreedAmountCents: number;
  currency: string;
  settlementAmountShannons: string;
  settlementAmountCkb: string;
  eurToTestCkbRate: string;
  carrierFiberPubkey: string | null;
  status: ShipmentStatus;
  disputeReason: string | null;
  disputedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deliveryProof: DeliveryProofDTO | null;
  invoice: CarrierInvoiceDTO | null;
  latestPayment: PaymentDTO | null;
  payments: PaymentDTO[];
  auditEvents: AuditEventDTO[];
  blockingReasons: string[];
}

export interface NodeSummaryDTO {
  rpcUrl: string;
  reachable: boolean;
  verifiedTestnet: boolean;
  version: string | null;
  pubkey: string | null;
  nodeName: string | null;
  chainHash: string | null;
  channelCount: number;
  readyChannelCount: number;
  peersCount: number;
  readyLocalBalanceShannons: string;
  readyLocalBalanceCkb: string;
  error: string | null;
}

export interface RailStatusDTO {
  mode: PaymentMode;
  healthy: boolean;
  assetLabel: string;
  simulatedBalanceShannons?: string;
  simulatedBalanceCkb?: string;
  simulatedTimeoutNext?: boolean;
  simulatedTimeoutOutcome?: "Success" | "Failed";
  forwarderNode?: NodeSummaryDTO;
  carrierNode?: NodeSummaryDTO | null;
  error?: string | null;
}

export interface WorkerStatusDTO {
  running: boolean;
  pollIntervalMs: number;
  tickCount: number;
  lastTickAt: string | null;
  lastFiberHealthy: boolean | null;
  autoReconciledCount: number;
  lastError: string | null;
}

export interface AppConfigDTO {
  paymentMode: PaymentMode;
  eurToTestCkbRate: string;
  railStatus: RailStatusDTO;
  forwarderRpcUrl: string;
  carrierRpcUrl: string | null;
  worker?: WorkerStatusDTO;
}

export interface PaymentAttemptResult {
  ok: boolean;
  code:
    | "PAID"
    | "UNCERTAIN"
    | "DUPLICATE_PAYMENT_PREVENTED"
    | "BLOCKED_DISPUTED"
    | "BLOCKED_MISSING_POD"
    | "BLOCKED_MISSING_INVOICE"
    | "BLOCKED_INVOICE_MISMATCH"
    | "BLOCKED_INVOICE_UNAPPROVED"
    | "INSUFFICIENT_FUNDS"
    | "MAINNET_FORBIDDEN"
    | "WRONG_NETWORK"
    | "FIBER_TESTNET_UNAVAILABLE"
    | "CARRIER_INVOICE_REQUIRED"
    | "INVALID_INVOICE"
    | "FIBER_PAYMENT_FAILED";
  message: string;
  payment?: PaymentDTO;
  shipment?: ShipmentDTO;
}

export interface CreateShipmentInput {
  reference: string;
  forwarderName: string;
  carrierName: string;
  carrierCountry: string;
  origin: string;
  destination: string;
  agreedAmountCents: number;
  currency: string;
  carrierFiberPubkey?: string | null;
}

export interface RecordPodInput {
  cmrNumber: string;
  deliveredAt: string;
  signedBy: string;
  documentHash?: string | null;
  notes?: string | null;
}

export interface RegisterInvoiceInput {
  invoiceNumber: string;
  carrierName: string;
  orderReference: string;
  amountCents: number;
  currency: string;
  fiberPaymentRequest?: string | null;
}

export function formatShannonsAsCkb(shannonsStr: string): string {
  const val = BigInt(shannonsStr);
  const negative = val < 0n;
  const abs = negative ? -val : val;
  const whole = abs / SHANNONS_PER_CKB;
  const frac = (abs % SHANNONS_PER_CKB).toString().padStart(8, "0").replace(/0+$/, "");
  const sign = negative ? "-" : "";
  return frac.length > 0 ? `${sign}${whole}.${frac}` : `${sign}${whole}`;
}

export function formatCents(cents: number, currency: string): string {
  const amount = (cents / 100).toFixed(2);
  return `${amount} ${currency.toUpperCase()}`;
}

export function computeTestCkbShannonsFromCents(
  amountCents: number,
  rateStr: string = DEFAULT_EUR_TO_TEST_CKB_RATE,
): bigint {
  // Exact decimal math: cents / 100 * rate * 1e8 shannons
  const trimmed = rateStr.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid EUR_TO_TEST_CKB_RATE: ${rateStr}`);
  }
  const [whole, frac = ""] = trimmed.split(".");
  const scale = 10n ** BigInt(frac.length);
  const rateNum = BigInt(whole) * scale + (frac.length > 0 ? BigInt(frac) : 0n);
  // (amountCents * rateNum * 100_000_000) / (100 * scale)
  return (BigInt(Math.round(amountCents)) * rateNum * 1_000_000n) / scale;
}

export interface InvoiceMatchEvaluation {
  matched: boolean;
  checks: {
    carrier: boolean;
    reference: boolean;
    amount: boolean;
    currency: boolean;
  };
  reasons: string[];
}

export function evaluateInvoiceMatch(
  shipment: {
    carrierName: string;
    reference: string;
    agreedAmountCents: number;
    currency: string;
  },
  invoice: {
    carrierName: string;
    orderReference: string;
    amountCents: number;
    currency: string;
  },
): InvoiceMatchEvaluation {
  const reasons: string[] = [];

  const normCarrierA = shipment.carrierName
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  const normCarrierB = invoice.carrierName
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  const carrier = normCarrierA === normCarrierB;
  if (!carrier) {
    reasons.push(
      `Carrier mismatch: order has "${shipment.carrierName}", invoice has "${invoice.carrierName}".`,
    );
  }

  const reference = shipment.reference.trim() === invoice.orderReference.trim();
  if (!reference) {
    reasons.push(
      `Order reference mismatch: order is "${shipment.reference}", invoice references "${invoice.orderReference}".`,
    );
  }

  const amount =
    Math.round(shipment.agreedAmountCents) === Math.round(invoice.amountCents);
  if (!amount) {
    reasons.push(
      `Amount mismatch: order is ${(shipment.agreedAmountCents / 100).toFixed(2)}, invoice is ${(invoice.amountCents / 100).toFixed(2)}.`,
    );
  }

  const currency =
    shipment.currency.trim().toUpperCase() ===
    invoice.currency.trim().toUpperCase();
  if (!currency) {
    reasons.push(
      `Currency mismatch: order is ${shipment.currency.toUpperCase()}, invoice is ${invoice.currency.trim().toUpperCase()}.`,
    );
  }

  return {
    matched: reasons.length === 0,
    checks: { carrier, reference, amount, currency },
    reasons,
  };
}
