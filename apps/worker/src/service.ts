import crypto from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  computeTestCkbShannonsFromCents,
  DEFAULT_EUR_TO_TEST_CKB_RATE,
  evaluateInvoiceMatch,
  formatShannonsAsCkb,
  type AppConfigDTO,
  type AuditEventDTO,
  type CarrierInvoiceDTO,
  type CreateShipmentInput,
  type DeliveryProofDTO,
  type InvoiceMatchEvaluation,
  type PaymentAttemptResult,
  type PaymentDTO,
  type PaymentMode,
  type RecordPodInput,
  type RegisterInvoiceInput,
  type ShipmentDTO,
  type ShipmentStatus,
} from "@fiber-freight/shared";
import {
  appendAuditEvent,
  getSetting,
  setSetting,
  withImmediateTransaction,
  type AppDatabase,
} from "./db.js";
import type { PaymentRail } from "./payment-rail.js";
import {
  auditEvents,
  carrierInvoices,
  deliveryProofs,
  payments,
  shipments,
  simulatedFiberPayments,
  type PaymentRow,
} from "./schema.js";

export { evaluateInvoiceMatch, type InvoiceMatchEvaluation };

export interface FreightServiceConfig {
  carrierRpcUrl: string;
}

const ACTIVE_PAYMENT_STATUSES = [
  "RESERVED",
  "AWAITING_PAYMENT",
  "IN_FLIGHT",
  "UNCERTAIN",
  "SUCCEEDED",
] as const;

export class FreightPaymentService {
  constructor(
    private readonly db: AppDatabase,
    private readonly rails: Record<PaymentMode, PaymentRail>,
    private readonly config: FreightServiceConfig,
  ) {}

  getPaymentMode(): PaymentMode {
    const val = getSetting(this.db, "payment_mode", "SIMULATED");
    return val === "FIBER_TESTNET" ? "FIBER_TESTNET" : "SIMULATED";
  }

  setPaymentMode(mode: PaymentMode): void {
    if (mode !== "SIMULATED" && mode !== "FIBER_TESTNET") {
      throw new Error(`Invalid payment mode: ${String(mode)}`);
    }
    setSetting(this.db, "payment_mode", mode);
  }

  getEurToTestCkbRate(): string {
    return getSetting(this.db, "eur_to_test_ckb_rate", DEFAULT_EUR_TO_TEST_CKB_RATE);
  }

  getActiveRail(): PaymentRail {
    return this.rails[this.getPaymentMode()];
  }

  async getAppConfig(): Promise<AppConfigDTO> {
    const mode = this.getPaymentMode();
    const railStatus = await this.rails[mode].getStatus();
    return {
      paymentMode: mode,
      eurToTestCkbRate: this.getEurToTestCkbRate(),
      railStatus,
      carrierRpcUrl: this.config.carrierRpcUrl,
    };
  }

  createShipment(input: CreateShipmentInput, actor = "operations"): ShipmentDTO {
    const reference = input.reference.trim();
    const forwarderName = input.forwarderName.trim();
    const carrierName = input.carrierName.trim();
    const carrierCountry = input.carrierCountry.trim();
    const origin = input.origin.trim();
    const destination = input.destination.trim();
    const currency = input.currency.trim().toUpperCase();
    const agreedAmountCents = Math.round(input.agreedAmountCents);

    if (!reference) throw new Error("Order reference is required.");
    if (!forwarderName) throw new Error("Forwarder name is required.");
    if (!carrierName) throw new Error("Carrier name is required.");
    if (!origin || !destination) throw new Error("Origin and destination are required.");
    if (!Number.isFinite(agreedAmountCents) || agreedAmountCents <= 0) {
      throw new Error("Agreed amount must be greater than zero.");
    }
    if (!currency) throw new Error("Currency is required.");

    const rate = this.getEurToTestCkbRate();
    const settlementShannons = computeTestCkbShannonsFromCents(agreedAmountCents, rate);
    const id = `shp_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    withImmediateTransaction(this.db, (tx) => {
      tx.insert(shipments)
        .values({
          id,
          reference,
          forwarderName,
          carrierName,
          carrierCountry: carrierCountry || "Unknown",
          origin,
          destination,
          agreedAmountCents,
          currency,
          settlementAmountShannons: settlementShannons.toString(),
          eurToTestCkbRate: rate,
          carrierFiberPubkey: input.carrierFiberPubkey?.trim() || null,
          status: "REGISTERED",
          disputeReason: null,
          disputedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      appendAuditEvent(
        tx,
        id,
        "SHIPMENT_CREATED",
        actor,
        `Registered transport order ${reference}: ${origin} → ${destination} (${(agreedAmountCents / 100).toFixed(2)} ${currency}, test settlement ${formatShannonsAsCkb(settlementShannons.toString())} Test CKB).`,
        { reference, agreedAmountCents, currency, rate },
      );
    });

    return this.getShipment(id)!;
  }

  listShipments(): ShipmentDTO[] {
    const rows = this.db
      .select({ id: shipments.id })
      .from(shipments)
      .orderBy(desc(shipments.createdAt))
      .all();
    return rows.map((r) => this.getShipment(r.id)!);
  }

  getShipment(shipmentId: string): ShipmentDTO | null {
    const row = this.db
      .select()
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
      .get();
    if (!row) return null;

    const podRow = this.db
      .select()
      .from(deliveryProofs)
      .where(eq(deliveryProofs.shipmentId, shipmentId))
      .get();

    const invRow = this.db
      .select()
      .from(carrierInvoices)
      .where(eq(carrierInvoices.shipmentId, shipmentId))
      .get();

    const payRows = this.db
      .select()
      .from(payments)
      .where(eq(payments.shipmentId, shipmentId))
      .orderBy(desc(payments.createdAt))
      .all();

    const auditRows = this.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.shipmentId, shipmentId))
      .orderBy(asc(auditEvents.id))
      .all();

    const deliveryProof: DeliveryProofDTO | null = podRow
      ? {
          id: podRow.id,
          shipmentId: podRow.shipmentId,
          cmrNumber: podRow.cmrNumber,
          deliveredAt: podRow.deliveredAt,
          signedBy: podRow.signedBy,
          documentHash: podRow.documentHash ?? null,
          notes: podRow.notes ?? null,
          recordedAt: podRow.recordedAt,
        }
      : null;

    const invoice: CarrierInvoiceDTO | null = invRow
      ? {
          id: invRow.id,
          shipmentId: invRow.shipmentId,
          invoiceNumber: invRow.invoiceNumber,
          carrierName: invRow.carrierName,
          orderReference: invRow.orderReference,
          amountCents: invRow.amountCents,
          currency: invRow.currency,
          fiberPaymentRequest: invRow.fiberPaymentRequest ?? null,
          matchStatus: invRow.matchStatus as "MATCHED" | "MISMATCHED",
          mismatchReasons: JSON.parse(invRow.mismatchReasonsJson) as string[],
          approved: invRow.approved === 1,
          approvedBy: invRow.approvedBy ?? null,
          approvedAt: invRow.approvedAt ?? null,
          createdAt: invRow.createdAt,
          updatedAt: invRow.updatedAt,
        }
      : null;

    const paymentDTOs: PaymentDTO[] = payRows.map(mapPaymentRow);
    const latestPayment = paymentDTOs[0] ?? null;

    const auditEventDTOs: AuditEventDTO[] = auditRows.map((a) => ({
      id: a.id,
      shipmentId: a.shipmentId,
      eventType: a.eventType,
      actor: a.actor,
      summary: a.summary,
      details: a.detailsJson
        ? (JSON.parse(a.detailsJson) as Record<string, unknown>)
        : null,
      createdAt: a.createdAt,
    }));

    const status = row.status as ShipmentStatus;
    const blockingReasons: string[] = [];
    if (status === "DISPUTED") {
      blockingReasons.push(
        `Dispute open: ${row.disputeReason || "Under review"}`,
      );
    }
    if (!deliveryProof) {
      blockingReasons.push("Missing proof of delivery (CMR/POD)");
    }
    if (!invoice) {
      blockingReasons.push("Missing carrier invoice");
    } else {
      if (invoice.matchStatus !== "MATCHED") {
        blockingReasons.push(...invoice.mismatchReasons);
      }
      if (!invoice.approved) {
        blockingReasons.push("Invoice not yet approved");
      }
    }
    if (latestPayment?.status === "AWAITING_PAYMENT") {
      blockingReasons.push(
        "Fiber invoice issued — awaiting payment via Fiber Studio",
      );
    }
    if (latestPayment?.status === "UNCERTAIN") {
      blockingReasons.push(
        "Previous payment outcome is uncertain — reconcile before retrying",
      );
    }

    return {
      id: row.id,
      reference: row.reference,
      forwarderName: row.forwarderName,
      carrierName: row.carrierName,
      carrierCountry: row.carrierCountry,
      origin: row.origin,
      destination: row.destination,
      agreedAmountCents: row.agreedAmountCents,
      currency: row.currency,
      settlementAmountShannons: row.settlementAmountShannons,
      settlementAmountCkb: formatShannonsAsCkb(row.settlementAmountShannons),
      eurToTestCkbRate: row.eurToTestCkbRate,
      carrierFiberPubkey: row.carrierFiberPubkey ?? null,
      status,
      disputeReason: row.disputeReason ?? null,
      disputedAt: row.disputedAt ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      deliveryProof,
      invoice,
      latestPayment,
      payments: paymentDTOs,
      auditEvents: auditEventDTOs,
      blockingReasons,
    };
  }

  private assertNotLockedByPayment(tx: AppDatabase, shipmentId: string): void {
    const active = tx
      .select({ id: payments.id, status: payments.status })
      .from(payments)
      .where(
        and(
          eq(payments.shipmentId, shipmentId),
          inArray(payments.status, [...ACTIVE_PAYMENT_STATUSES]),
        ),
      )
      .get();
    if (active) {
      throw new Error(
        `Cannot modify shipment details while payment ${active.id} has status ${active.status}.`,
      );
    }
  }

  async recordDeliveryProof(
    shipmentId: string,
    input: RecordPodInput,
    actor = "warehouse",
  ): Promise<{ shipment: ShipmentDTO; paymentAttempt: PaymentAttemptResult | null }> {
    const cmrNumber = input.cmrNumber.trim();
    const signedBy = input.signedBy.trim();
    const deliveredAt = input.deliveredAt.trim();
    if (!cmrNumber) throw new Error("CMR/POD number is required.");
    if (!signedBy) throw new Error("Receiver signature/name is required.");
    if (!deliveredAt) throw new Error("Delivery timestamp is required.");

    const shouldAutoPay = withImmediateTransaction(this.db, (tx) => {
      const shipment = tx
        .select({ id: shipments.id, status: shipments.status })
        .from(shipments)
        .where(eq(shipments.id, shipmentId))
        .get();
      if (!shipment) throw new Error(`Shipment ${shipmentId} not found.`);
      this.assertNotLockedByPayment(tx, shipmentId);

      const now = new Date().toISOString();
      const existing = tx
        .select({ id: deliveryProofs.id })
        .from(deliveryProofs)
        .where(eq(deliveryProofs.shipmentId, shipmentId))
        .get();

      const podId = existing?.id ?? `pod_${crypto.randomUUID().slice(0, 8)}`;
      if (existing) {
        tx.update(deliveryProofs)
          .set({
            cmrNumber,
            deliveredAt,
            signedBy,
            documentHash: input.documentHash?.trim() || null,
            notes: input.notes?.trim() || null,
            recordedAt: now,
          })
          .where(eq(deliveryProofs.shipmentId, shipmentId))
          .run();
      } else {
        tx.insert(deliveryProofs)
          .values({
            id: podId,
            shipmentId,
            cmrNumber,
            deliveredAt,
            signedBy,
            documentHash: input.documentHash?.trim() || null,
            notes: input.notes?.trim() || null,
            recordedAt: now,
          })
          .run();
      }

      if (shipment.status !== "DISPUTED") {
        tx.update(shipments)
          .set({ status: "DELIVERED", updatedAt: now })
          .where(eq(shipments.id, shipmentId))
          .run();
      }

      appendAuditEvent(
        tx,
        shipmentId,
        "POD_RECORDED",
        actor,
        `Recorded proof of delivery (CMR ${cmrNumber}), signed by ${signedBy}.`,
        {
          cmrNumber,
          deliveredAt,
          signedBy,
          documentHash: input.documentHash?.trim() || null,
        },
      );

      const inv = tx
        .select({
          matchStatus: carrierInvoices.matchStatus,
          approved: carrierInvoices.approved,
        })
        .from(carrierInvoices)
        .where(eq(carrierInvoices.shipmentId, shipmentId))
        .get();

      return (
        shipment.status !== "DISPUTED" &&
        inv?.matchStatus === "MATCHED" &&
        inv.approved === 1
      );
    });

    let paymentAttempt: PaymentAttemptResult | null = null;
    if (shouldAutoPay) {
      paymentAttempt = await this.triggerPayment(shipmentId, "auto-trigger");
    }

    return {
      shipment: this.getShipment(shipmentId)!,
      paymentAttempt,
    };
  }

  registerInvoice(
    shipmentId: string,
    input: RegisterInvoiceInput,
    actor = "accounts-payable",
  ): ShipmentDTO {
    const invoiceNumber = input.invoiceNumber.trim();
    const carrierName = input.carrierName.trim();
    const orderReference = input.orderReference.trim();
    const currency = input.currency.trim().toUpperCase();
    const amountCents = Math.round(input.amountCents);

    if (!invoiceNumber) throw new Error("Invoice number is required.");
    if (!carrierName) throw new Error("Invoice carrier name is required.");
    if (!orderReference) throw new Error("Invoice order reference is required.");
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      throw new Error("Invoice amount must be greater than zero.");
    }
    if (!currency) throw new Error("Invoice currency is required.");

    withImmediateTransaction(this.db, (tx) => {
      const shipment = tx
        .select({
          id: shipments.id,
          reference: shipments.reference,
          carrierName: shipments.carrierName,
          agreedAmountCents: shipments.agreedAmountCents,
          currency: shipments.currency,
        })
        .from(shipments)
        .where(eq(shipments.id, shipmentId))
        .get();
      if (!shipment) throw new Error(`Shipment ${shipmentId} not found.`);
      this.assertNotLockedByPayment(tx, shipmentId);

      const evaluation = evaluateInvoiceMatch(shipment, {
        carrierName,
        orderReference,
        amountCents,
        currency,
      });
      const matchStatus = evaluation.matched ? "MATCHED" : "MISMATCHED";
      const now = new Date().toISOString();
      const existing = tx
        .select({ id: carrierInvoices.id })
        .from(carrierInvoices)
        .where(eq(carrierInvoices.shipmentId, shipmentId))
        .get();
      const invoiceId = existing?.id ?? `inv_${crypto.randomUUID().slice(0, 8)}`;

      // Re-registering an invoice always resets approval until re-checked.
      if (existing) {
        tx.update(carrierInvoices)
          .set({
            invoiceNumber,
            carrierName,
            orderReference,
            amountCents,
            currency,
            fiberPaymentRequest: input.fiberPaymentRequest?.trim() || null,
            matchStatus,
            mismatchReasonsJson: JSON.stringify(evaluation.reasons),
            approved: 0,
            approvedBy: null,
            approvedAt: null,
            updatedAt: now,
          })
          .where(eq(carrierInvoices.shipmentId, shipmentId))
          .run();
      } else {
        tx.insert(carrierInvoices)
          .values({
            id: invoiceId,
            shipmentId,
            invoiceNumber,
            carrierName,
            orderReference,
            amountCents,
            currency,
            fiberPaymentRequest: input.fiberPaymentRequest?.trim() || null,
            matchStatus,
            mismatchReasonsJson: JSON.stringify(evaluation.reasons),
            approved: 0,
            approvedBy: null,
            approvedAt: null,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }

      appendAuditEvent(
        tx,
        shipmentId,
        evaluation.matched ? "INVOICE_MATCHED" : "INVOICE_MISMATCHED",
        actor,
        evaluation.matched
          ? `Registered carrier invoice ${invoiceNumber} — all 4 fields matched transport order.`
          : `Registered carrier invoice ${invoiceNumber} — BLOCKED due to mismatch: ${evaluation.reasons.join(" ")}`,
        { invoiceNumber, matchStatus, reasons: evaluation.reasons },
      );
    });

    return this.getShipment(shipmentId)!;
  }

  async approveInvoice(
    shipmentId: string,
    actor = "finance-director",
  ): Promise<{ shipment: ShipmentDTO; paymentAttempt: PaymentAttemptResult | null }> {
    const shouldAutoPay = withImmediateTransaction(this.db, (tx) => {
      const shipment = tx
        .select({ id: shipments.id, status: shipments.status })
        .from(shipments)
        .where(eq(shipments.id, shipmentId))
        .get();
      if (!shipment) throw new Error(`Shipment ${shipmentId} not found.`);
      this.assertNotLockedByPayment(tx, shipmentId);

      const invoice = tx
        .select({
          id: carrierInvoices.id,
          invoiceNumber: carrierInvoices.invoiceNumber,
          matchStatus: carrierInvoices.matchStatus,
          mismatchReasonsJson: carrierInvoices.mismatchReasonsJson,
        })
        .from(carrierInvoices)
        .where(eq(carrierInvoices.shipmentId, shipmentId))
        .get();
      if (!invoice) {
        throw new Error("Register a carrier invoice before approving.");
      }
      if (invoice.matchStatus !== "MATCHED") {
        const reasons = JSON.parse(invoice.mismatchReasonsJson) as string[];
        throw new Error(
          `Cannot approve mismatched invoice ${invoice.invoiceNumber}: ${reasons.join(" ")}`,
        );
      }

      const now = new Date().toISOString();
      tx.update(carrierInvoices)
        .set({
          approved: 1,
          approvedBy: actor,
          approvedAt: now,
          updatedAt: now,
        })
        .where(eq(carrierInvoices.shipmentId, shipmentId))
        .run();

      appendAuditEvent(
        tx,
        shipmentId,
        "INVOICE_APPROVED",
        actor,
        `Approved invoice ${invoice.invoiceNumber} for payout once delivery & dispute checks clear.`,
        { invoiceNumber: invoice.invoiceNumber },
      );

      const pod = tx
        .select({ id: deliveryProofs.id })
        .from(deliveryProofs)
        .where(eq(deliveryProofs.shipmentId, shipmentId))
        .get();

      return shipment.status !== "DISPUTED" && Boolean(pod);
    });

    let paymentAttempt: PaymentAttemptResult | null = null;
    if (shouldAutoPay) {
      paymentAttempt = await this.triggerPayment(shipmentId, "auto-trigger");
    }

    return {
      shipment: this.getShipment(shipmentId)!,
      paymentAttempt,
    };
  }

  raiseDispute(shipmentId: string, reason: string, actor = "operations"): ShipmentDTO {
    const trimmed = reason.trim();
    if (!trimmed) throw new Error("Dispute reason is required.");

    withImmediateTransaction(this.db, (tx) => {
      const shipment = tx
        .select({ id: shipments.id, status: shipments.status })
        .from(shipments)
        .where(eq(shipments.id, shipmentId))
        .get();
      if (!shipment) throw new Error(`Shipment ${shipmentId} not found.`);
      if (shipment.status === "PAID") {
        throw new Error("Cannot raise a dispute after payment has already settled.");
      }
      this.assertNotLockedByPayment(tx, shipmentId);
      const now = new Date().toISOString();
      tx.update(shipments)
        .set({
          status: "DISPUTED",
          disputeReason: trimmed,
          disputedAt: now,
          updatedAt: now,
        })
        .where(eq(shipments.id, shipmentId))
        .run();

      appendAuditEvent(
        tx,
        shipmentId,
        "DISPUTE_RAISED",
        actor,
        `Dispute raised — payout held: ${trimmed}`,
        { reason: trimmed },
      );
    });

    return this.getShipment(shipmentId)!;
  }

  resolveDispute(
    shipmentId: string,
    resolutionNote: string,
    actor = "operations",
  ): ShipmentDTO {
    withImmediateTransaction(this.db, (tx) => {
      const shipment = tx
        .select({ id: shipments.id, status: shipments.status })
        .from(shipments)
        .where(eq(shipments.id, shipmentId))
        .get();
      if (!shipment) throw new Error(`Shipment ${shipmentId} not found.`);
      if (shipment.status !== "DISPUTED") {
        throw new Error("Shipment is not currently disputed.");
      }
      const pod = tx
        .select({ id: deliveryProofs.id })
        .from(deliveryProofs)
        .where(eq(deliveryProofs.shipmentId, shipmentId))
        .get();
      const nextStatus: ShipmentStatus = pod ? "DELIVERED" : "REGISTERED";
      const now = new Date().toISOString();
      tx.update(shipments)
        .set({
          status: nextStatus,
          disputeReason: null,
          disputedAt: null,
          updatedAt: now,
        })
        .where(eq(shipments.id, shipmentId))
        .run();

      appendAuditEvent(
        tx,
        shipmentId,
        "DISPUTE_RESOLVED",
        actor,
        `Dispute resolved: ${resolutionNote.trim() || "Cleared for settlement."}`,
        { resolutionNote: resolutionNote.trim() },
      );
    });

    return this.getShipment(shipmentId)!;
  }

  /**
   * Atomically validates all payout gates, reserves the sole active payment slot in SQLite
   * (enforced by BOTH BEGIN IMMEDIATE and partial unique index idx_one_active_payment_per_shipment),
   * requests a zero-metadata testnet Fiber invoice from the carrier node, and transitions the
   * shipment to AWAITING_PAYMENT so the payer can scan/pay it in Fiber Studio.
   * Never falls back from FIBER_TESTNET to SIMULATED.
   */
  async triggerPayment(
    shipmentId: string,
    actor = "operations",
  ): Promise<PaymentAttemptResult> {
    const activeRail = this.getActiveRail();

    type ReserveOutcome =
      | {
          reserved: true;
          paymentId: string;
          amountShannons: bigint;
          providedInvoice: string | null;
          mode: PaymentMode;
        }
      | {
          reserved: false;
          result: PaymentAttemptResult;
        };

    const reserve: ReserveOutcome = withImmediateTransaction(this.db, (tx) => {
      const shipment = tx
        .select()
        .from(shipments)
        .where(eq(shipments.id, shipmentId))
        .get();
      if (!shipment) {
        throw new Error(`Shipment ${shipmentId} not found.`);
      }

      const existingActive = tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.shipmentId, shipmentId),
            inArray(payments.status, [...ACTIVE_PAYMENT_STATUSES]),
          ),
        )
        .orderBy(desc(payments.createdAt))
        .limit(1)
        .get();

      if (existingActive) {
        const dto = mapPaymentRow(existingActive);
        appendAuditEvent(
          tx,
          shipmentId,
          "DUPLICATE_PAYMENT_PREVENTED",
          actor,
          `Blocked duplicate payment attempt — existing payment ${dto.id} is ${dto.status}.`,
          { existingPaymentId: dto.id, existingStatus: dto.status },
        );
        return {
          reserved: false,
          result: {
            ok: false,
            code: "DUPLICATE_PAYMENT_PREVENTED",
            message: `Duplicate payment prevented: existing payment ${dto.id} has status ${dto.status}.`,
            payment: dto,
          },
        };
      }

      if (shipment.status === "DISPUTED") {
        const msg = `Payment blocked: dispute is open (${shipment.disputeReason ?? ""}).`;
        appendAuditEvent(tx, shipmentId, "PAYMENT_BLOCKED", actor, msg);
        return {
          reserved: false,
          result: { ok: false, code: "BLOCKED_DISPUTED", message: msg },
        };
      }

      const pod = tx
        .select({ id: deliveryProofs.id })
        .from(deliveryProofs)
        .where(eq(deliveryProofs.shipmentId, shipmentId))
        .get();
      if (!pod) {
        const msg = "Payment blocked: missing proof of delivery (CMR/POD).";
        appendAuditEvent(tx, shipmentId, "PAYMENT_BLOCKED", actor, msg);
        return {
          reserved: false,
          result: { ok: false, code: "BLOCKED_MISSING_POD", message: msg },
        };
      }

      const invoice = tx
        .select()
        .from(carrierInvoices)
        .where(eq(carrierInvoices.shipmentId, shipmentId))
        .get();
      if (!invoice) {
        const msg = "Payment blocked: carrier invoice has not been registered.";
        appendAuditEvent(tx, shipmentId, "PAYMENT_BLOCKED", actor, msg);
        return {
          reserved: false,
          result: { ok: false, code: "BLOCKED_MISSING_INVOICE", message: msg },
        };
      }

      if (invoice.matchStatus !== "MATCHED") {
        const reasons = JSON.parse(invoice.mismatchReasonsJson) as string[];
        const msg = `Payment blocked: invoice mismatch (${reasons.join(" ")}).`;
        appendAuditEvent(tx, shipmentId, "PAYMENT_BLOCKED", actor, msg);
        return {
          reserved: false,
          result: { ok: false, code: "BLOCKED_INVOICE_MISMATCH", message: msg },
        };
      }

      if (invoice.approved !== 1) {
        const msg = "Payment blocked: invoice has not been approved.";
        appendAuditEvent(tx, shipmentId, "PAYMENT_BLOCKED", actor, msg);
        return {
          reserved: false,
          result: { ok: false, code: "BLOCKED_INVOICE_UNAPPROVED", message: msg },
        };
      }

      const paymentId = `pay_${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      const amountStr = shipment.settlementAmountShannons;

      tx.insert(payments)
        .values({
          id: paymentId,
          shipmentId,
          invoiceId: invoice.id,
          mode: activeRail.mode,
          commercialAmountCents: shipment.agreedAmountCents,
          commercialCurrency: shipment.currency,
          settlementAssetLabel: activeRail.assetLabel,
          settlementAmountShannons: amountStr,
          status: "RESERVED",
          fiberPaymentHash: null,
          fiberPaymentPreimage: null,
          fiberInvoiceAddress: null,
          fiberFeeShannons: null,
          failureCode: null,
          failureReason: null,
          createdAt: now,
          updatedAt: now,
          settledAt: null,
          reconciledAt: null,
        })
        .run();

      appendAuditEvent(
        tx,
        shipmentId,
        "PAYMENT_RESERVED",
        actor,
        `Reserved single payout slot ${paymentId} in ${activeRail.mode} mode for ${formatShannonsAsCkb(amountStr)} Test CKB.`,
        { paymentId, mode: activeRail.mode },
      );

      return {
        reserved: true,
        paymentId,
        amountShannons: BigInt(amountStr),
        providedInvoice: invoice.fiberPaymentRequest ?? null,
        mode: activeRail.mode,
      };
    });

    if (!reserve.reserved) {
      return {
        ...reserve.result,
        shipment: this.getShipment(shipmentId)!,
      };
    }

    const markFailed = (
      code: PaymentAttemptResult["code"],
      reason: string,
    ): PaymentAttemptResult => {
      const now = new Date().toISOString();
      withImmediateTransaction(this.db, (tx) => {
        tx.update(payments)
          .set({
            status: "FAILED",
            failureCode: code,
            failureReason: reason,
            updatedAt: now,
          })
          .where(eq(payments.id, reserve.paymentId))
          .run();
        tx.update(shipments)
          .set({ status: "PAYMENT_FAILED", updatedAt: now })
          .where(eq(shipments.id, shipmentId))
          .run();
        appendAuditEvent(tx, shipmentId, "PAYMENT_FAILED", actor, reason, {
          paymentId: reserve.paymentId,
          code,
        });
      });
      const updated = this.getShipment(shipmentId)!;
      return {
        ok: false,
        code,
        message: reason,
        payment: updated.latestPayment ?? undefined,
        shipment: updated,
      };
    };

    // Phase B: Create / verify zero-metadata testnet Fiber invoice on the carrier node
    const prepared = await activeRail.createPaymentInvoice({
      amountShannons: reserve.amountShannons,
      providedInvoice: reserve.providedInvoice,
    });
    if (!prepared.ok) {
      return markFailed(prepared.code, prepared.reason);
    }

    const issuedAt = new Date().toISOString();
    withImmediateTransaction(this.db, (tx) => {
      tx.update(payments)
        .set({
          status: "AWAITING_PAYMENT",
          fiberPaymentHash: prepared.paymentHash,
          fiberInvoiceAddress: prepared.invoiceAddress,
          failureCode: null,
          failureReason: null,
          updatedAt: issuedAt,
        })
        .where(eq(payments.id, reserve.paymentId))
        .run();
      tx.update(shipments)
        .set({ status: "AWAITING_PAYMENT", updatedAt: issuedAt })
        .where(eq(shipments.id, shipmentId))
        .run();
      appendAuditEvent(
        tx,
        shipmentId,
        "PAYMENT_INVOICE_ISSUED",
        actor,
        `Issued Fiber invoice for ${formatShannonsAsCkb(reserve.amountShannons.toString())} Test CKB (${reserve.mode}) — awaiting payment via Fiber Studio.`,
        {
          paymentId: reserve.paymentId,
          mode: reserve.mode,
          paymentHash: prepared.paymentHash,
        },
      );
    });

    const updated = this.getShipment(shipmentId)!;
    return {
      ok: true,
      code: "AWAITING_PAYMENT",
      message:
        "Fiber invoice ready. Scan the QR code or copy the invoice in Fiber Studio to pay.",
      payment: updated.latestPayment ?? undefined,
      shipment: updated,
    };
  }

  private settlePaymentInDb(params: {
    shipmentId: string;
    paymentId: string;
    paymentHash: string;
    paymentPreimage: string | null;
    feeShannons: string | null;
    existingSettledAt: string | null;
    actor: string;
    summary: string;
    now: string;
  }): ShipmentDTO {
    withImmediateTransaction(this.db, (tx) => {
      tx.update(payments)
        .set({
          status: "SUCCEEDED",
          fiberPaymentPreimage: params.paymentPreimage,
          fiberFeeShannons: params.feeShannons,
          failureCode: null,
          failureReason: null,
          settledAt: params.existingSettledAt ?? params.now,
          reconciledAt: params.now,
          updatedAt: params.now,
        })
        .where(eq(payments.id, params.paymentId))
        .run();
      tx.update(shipments)
        .set({ status: "PAID", updatedAt: params.now })
        .where(eq(shipments.id, params.shipmentId))
        .run();
      appendAuditEvent(
        tx,
        params.shipmentId,
        "PAYMENT_SETTLED",
        params.actor,
        params.summary,
        { paymentId: params.paymentId, paymentHash: params.paymentHash },
      );
    });
    return this.getShipment(params.shipmentId)!;
  }

  async reconcilePayment(
    shipmentId: string,
    paymentId?: string,
    actor = "operations",
  ): Promise<PaymentAttemptResult> {
    const row = paymentId
      ? this.db
          .select()
          .from(payments)
          .where(
            and(eq(payments.id, paymentId), eq(payments.shipmentId, shipmentId)),
          )
          .get()
      : this.db
          .select()
          .from(payments)
          .where(eq(payments.shipmentId, shipmentId))
          .orderBy(desc(payments.createdAt))
          .limit(1)
          .get();

    if (!row) {
      throw new Error(`No payment found for shipment ${shipmentId}.`);
    }

    const dto = mapPaymentRow(row);
    if (dto.status === "SUCCEEDED") {
      return {
        ok: true,
        code: "PAID",
        message: `Payment ${dto.id} is already settled.`,
        payment: dto,
        shipment: this.getShipment(shipmentId)!,
      };
    }
    if (
      dto.status !== "AWAITING_PAYMENT" &&
      dto.status !== "UNCERTAIN" &&
      dto.status !== "IN_FLIGHT"
    ) {
      throw new Error(
        `Only AWAITING_PAYMENT, UNCERTAIN, or IN_FLIGHT payments can be checked (current: ${dto.status}).`,
      );
    }
    if (!dto.fiberPaymentHash) {
      throw new Error(`Payment ${dto.id} has no payment hash to check.`);
    }

    const rail = this.rails[dto.mode];
    const outcome = await rail.checkInvoiceStatus({
      paymentHash: dto.fiberPaymentHash,
    });
    const now = new Date().toISOString();

    if (outcome.outcome === "PAID") {
      const updated = this.settlePaymentInDb({
        shipmentId,
        paymentId: dto.id,
        paymentHash: dto.fiberPaymentHash,
        paymentPreimage: outcome.paymentPreimage,
        feeShannons: outcome.feeShannons,
        existingSettledAt: dto.settledAt,
        actor,
        summary: `Carrier node confirmed invoice ${dto.id} was PAID via Fiber Studio.`,
        now,
      });
      return {
        ok: true,
        code: "PAID",
        message: `Invoice ${dto.id} paid and settled.`,
        payment: updated.latestPayment ?? undefined,
        shipment: updated,
      };
    }

    if (outcome.outcome === "FAILED") {
      withImmediateTransaction(this.db, (tx) => {
        tx.update(payments)
          .set({
            status: "FAILED",
            failureCode: outcome.code,
            failureReason: outcome.reason,
            reconciledAt: now,
            updatedAt: now,
          })
          .where(eq(payments.id, dto.id))
          .run();
        tx.update(shipments)
          .set({ status: "PAYMENT_FAILED", updatedAt: now })
          .where(eq(shipments.id, shipmentId))
          .run();
        appendAuditEvent(
          tx,
          shipmentId,
          "PAYMENT_INVOICE_CLOSED",
          actor,
          `Invoice ${dto.id} closed without settlement (${outcome.code}): ${outcome.reason}`,
          { paymentId: dto.id, paymentHash: dto.fiberPaymentHash, code: outcome.code },
        );
      });
      const updated = this.getShipment(shipmentId)!;
      return {
        ok: false,
        code: outcome.code,
        message: `${outcome.reason} You can generate a new invoice.`,
        payment: updated.latestPayment ?? undefined,
        shipment: updated,
      };
    }

    if (actor !== "worker-reconciler" && actor !== "ui-poller") {
      appendAuditEvent(
        this.db,
        shipmentId,
        "PAYMENT_AWAITING_CHECK",
        actor,
        outcome.reason,
        {
          paymentId: dto.id,
          paymentHash: dto.fiberPaymentHash,
          invoiceStatus: outcome.invoiceStatus,
        },
      );
    }
    const updated = this.getShipment(shipmentId)!;
    return {
      ok: false,
      code: "AWAITING_PAYMENT",
      message: outcome.reason,
      payment: updated.latestPayment ?? undefined,
      shipment: updated,
    };
  }

  async cancelInvoice(
    shipmentId: string,
    paymentId?: string,
    actor = "operations",
  ): Promise<PaymentAttemptResult> {
    const row = paymentId
      ? this.db
          .select()
          .from(payments)
          .where(
            and(eq(payments.id, paymentId), eq(payments.shipmentId, shipmentId)),
          )
          .get()
      : this.db
          .select()
          .from(payments)
          .where(eq(payments.shipmentId, shipmentId))
          .orderBy(desc(payments.createdAt))
          .limit(1)
          .get();

    if (!row || row.status !== "AWAITING_PAYMENT") {
      throw new Error(
        `No active AWAITING_PAYMENT invoice found for shipment ${shipmentId}.`,
      );
    }

    const dto = mapPaymentRow(row);
    if (!dto.fiberPaymentHash) {
      throw new Error(`Payment ${dto.id} has no payment hash to cancel.`);
    }

    const rail = this.rails[dto.mode];
    const check = await rail.checkInvoiceStatus({
      paymentHash: dto.fiberPaymentHash,
    });
    const now = new Date().toISOString();

    if (check.outcome === "PAID") {
      const updated = this.settlePaymentInDb({
        shipmentId,
        paymentId: dto.id,
        paymentHash: dto.fiberPaymentHash,
        paymentPreimage: check.paymentPreimage,
        feeShannons: check.feeShannons,
        existingSettledAt: dto.settledAt,
        actor,
        summary: `Invoice ${dto.id} was already paid before cancellation — marked as settled.`,
        now,
      });
      return {
        ok: true,
        code: "PAID",
        message: "Invoice was already paid before cancellation — marked as settled.",
        payment: updated.latestPayment ?? undefined,
        shipment: updated,
      };
    }

    if (check.outcome === "PENDING" && check.invoiceStatus === "Received") {
      throw new Error(
        "Incoming payment already received and settling — cannot cancel.",
      );
    }

    if (check.outcome === "PENDING") {
      const cancelRes = await rail.cancelInvoice({
        paymentHash: dto.fiberPaymentHash,
      });
      if (!cancelRes.ok) {
        throw new Error(
          cancelRes.reason || "Could not cancel invoice on carrier Fiber node.",
        );
      }
    }

    withImmediateTransaction(this.db, (tx) => {
      const pod = tx
        .select({ id: deliveryProofs.id })
        .from(deliveryProofs)
        .where(eq(deliveryProofs.shipmentId, shipmentId))
        .get();
      const nextStatus: ShipmentStatus = pod ? "DELIVERED" : "REGISTERED";

      tx.update(payments)
        .set({
          status: "FAILED",
          failureCode: "INVOICE_CANCELLED",
          failureReason: "Invoice cancelled before payment.",
          reconciledAt: now,
          updatedAt: now,
        })
        .where(eq(payments.id, dto.id))
        .run();
      tx.update(shipments)
        .set({ status: nextStatus, updatedAt: now })
        .where(eq(shipments.id, shipmentId))
        .run();
      appendAuditEvent(
        tx,
        shipmentId,
        "PAYMENT_INVOICE_CANCELLED",
        actor,
        `Cancelled unpaid Fiber invoice ${dto.id}.`,
        { paymentId: dto.id, paymentHash: dto.fiberPaymentHash },
      );
    });

    const updated = this.getShipment(shipmentId)!;
    return {
      ok: true,
      code: "INVOICE_CANCELLED",
      message:
        "Unpaid Fiber invoice cancelled. You can edit details or generate a new invoice.",
      payment: updated.latestPayment ?? undefined,
      shipment: updated,
    };
  }

  async simulateExternalPayment(
    shipmentId: string,
    actor = "fiber-studio-sim",
  ): Promise<PaymentAttemptResult> {
    const shipment = this.getShipment(shipmentId);
    if (!shipment) {
      throw new Error(`Shipment ${shipmentId} not found.`);
    }
    const latest = shipment.latestPayment;
    if (!latest || latest.status !== "AWAITING_PAYMENT") {
      throw new Error("No AWAITING_PAYMENT invoice found to simulate payment.");
    }
    if (latest.mode !== "SIMULATED") {
      throw new Error(
        "Simulated payment is only available when the order invoice was issued in SIMULATED mode.",
      );
    }
    if (!latest.fiberPaymentHash) {
      throw new Error(`Payment ${latest.id} has no payment hash.`);
    }

    const updatedRow = this.db
      .update(simulatedFiberPayments)
      .set({ status: "Paid", resolvedStatus: "Paid" })
      .where(eq(simulatedFiberPayments.paymentHash, latest.fiberPaymentHash))
      .run();

    if (updatedRow.changes === 0) {
      throw new Error(
        `Simulated invoice ${latest.fiberPaymentHash} not found in local store.`,
      );
    }

    return this.reconcilePayment(shipmentId, latest.id, actor);
  }
}

function mapPaymentRow(row: PaymentRow): PaymentDTO {
  return {
    id: row.id,
    shipmentId: row.shipmentId,
    invoiceId: row.invoiceId,
    mode: row.mode as PaymentMode,
    commercialAmountCents: row.commercialAmountCents,
    commercialCurrency: row.commercialCurrency,
    settlementAssetLabel: row.settlementAssetLabel,
    settlementAmountShannons: row.settlementAmountShannons,
    settlementAmountCkb: formatShannonsAsCkb(row.settlementAmountShannons),
    status: row.status as PaymentDTO["status"],
    fiberPaymentHash: row.fiberPaymentHash ?? null,
    fiberPaymentPreimage: row.fiberPaymentPreimage ?? null,
    fiberInvoiceAddress: row.fiberInvoiceAddress ?? null,
    fiberFeeShannons: row.fiberFeeShannons ?? null,
    failureCode: row.failureCode ?? null,
    failureReason: row.failureReason ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    settledAt: row.settledAt ?? null,
    reconciledAt: row.reconciledAt ?? null,
  };
}
