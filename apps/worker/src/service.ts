import crypto from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  computeTestCkbShannonsFromCents,
  DEFAULT_EUR_TO_TEST_CKB_RATE,
  formatShannonsAsCkb,
  type AppConfigDTO,
  type AuditEventDTO,
  type CarrierInvoiceDTO,
  type CreateShipmentInput,
  type DeliveryProofDTO,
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
  type PaymentRow,
} from "./schema.js";

export interface MatchEvaluation {
  matched: boolean;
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
): MatchEvaluation {
  const reasons: string[] = [];

  const normCarrierA = shipment.carrierName.trim().toLowerCase().replace(/\s+/g, " ");
  const normCarrierB = invoice.carrierName.trim().toLowerCase().replace(/\s+/g, " ");
  if (normCarrierA !== normCarrierB) {
    reasons.push(
      `Carrier mismatch: order has "${shipment.carrierName}", invoice has "${invoice.carrierName}".`,
    );
  }

  if (shipment.reference.trim() !== invoice.orderReference.trim()) {
    reasons.push(
      `Order reference mismatch: order is "${shipment.reference}", invoice references "${invoice.orderReference}".`,
    );
  }

  if (Math.round(shipment.agreedAmountCents) !== Math.round(invoice.amountCents)) {
    reasons.push(
      `Amount mismatch: order is ${(shipment.agreedAmountCents / 100).toFixed(2)}, invoice is ${(invoice.amountCents / 100).toFixed(2)}.`,
    );
  }

  if (shipment.currency.trim().toUpperCase() !== invoice.currency.trim().toUpperCase()) {
    reasons.push(
      `Currency mismatch: order is ${shipment.currency.toUpperCase()}, invoice is ${invoice.currency.trim().toUpperCase()}.`,
    );
  }

  return {
    matched: reasons.length === 0,
    reasons,
  };
}

export interface FreightServiceConfig {
  forwarderRpcUrl: string;
  carrierRpcUrl: string | null;
}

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
      forwarderRpcUrl: this.config.forwarderRpcUrl,
      carrierRpcUrl: this.config.carrierRpcUrl,
    };
  }

  topUpSimulatedBalance(addCkb: number): string {
    if (!Number.isFinite(addCkb) || addCkb <= 0) {
      throw new Error("Top-up amount must be a positive number.");
    }
    const addShannons = BigInt(Math.round(addCkb * 100_000_000));
    return withImmediateTransaction(this.db, (tx) => {
      const current = BigInt(getSetting(tx, "sim_balance_shannons", "0"));
      const next = current + addShannons;
      setSetting(tx, "sim_balance_shannons", next.toString());
      return next.toString();
    });
  }

  setSimulatedBalanceCkb(ckbAmount: number): string {
    if (!Number.isFinite(ckbAmount) || ckbAmount < 0) {
      throw new Error("Balance must be zero or positive.");
    }
    const shannons = BigInt(Math.round(ckbAmount * 100_000_000));
    setSetting(this.db, "sim_balance_shannons", shannons.toString());
    return shannons.toString();
  }

  setSimulatedTimeout(enabled: boolean, outcome: "Success" | "Failed" = "Success"): void {
    setSetting(this.db, "sim_timeout_next", enabled ? "1" : "0");
    setSetting(
      this.db,
      "sim_timeout_outcome",
      outcome === "Failed" ? "Failed" : "Success",
    );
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
          inArray(payments.status, [
            "RESERVED",
            "IN_FLIGHT",
            "UNCERTAIN",
            "SUCCEEDED",
          ]),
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
   * persists IN_FLIGHT + payment_hash BEFORE calling the payment rail, and never falls back
   * from FIBER_TESTNET to SIMULATED.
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
            inArray(payments.status, [
              "RESERVED",
              "IN_FLIGHT",
              "UNCERTAIN",
              "SUCCEEDED",
            ]),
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

    // Phase B1: Prepare / verify testnet Fiber invoice (NO commercial details sent)
    const prepared = await activeRail.prepareInvoice({
      amountShannons: reserve.amountShannons,
      providedInvoice: reserve.providedInvoice,
    });
    if (!prepared.ok) {
      return markFailed(prepared.code, prepared.reason);
    }

    // Phase B2: Liquidity / funds check
    const liquidity = await activeRail.checkLiquidity({
      amountShannons: reserve.amountShannons,
      invoiceAddress: prepared.invoiceAddress,
    });
    if (!liquidity.ok) {
      return markFailed(
        liquidity.code ?? "INSUFFICIENT_FUNDS",
        liquidity.reason ?? "Insufficient funds or channel liquidity.",
      );
    }

    // Phase B3: Persist IN_FLIGHT + payment_hash BEFORE dispatching!
    const inFlightAt = new Date().toISOString();
    withImmediateTransaction(this.db, (tx) => {
      tx.update(payments)
        .set({
          status: "IN_FLIGHT",
          fiberPaymentHash: prepared.paymentHash,
          fiberInvoiceAddress: prepared.invoiceAddress,
          updatedAt: inFlightAt,
        })
        .where(eq(payments.id, reserve.paymentId))
        .run();
    });

    // Phase B4: Execute payment
    const exec = await activeRail.executePayment({
      invoiceAddress: prepared.invoiceAddress,
      paymentHash: prepared.paymentHash,
      amountShannons: reserve.amountShannons,
    });

    const finishedAt = new Date().toISOString();
    if (exec.outcome === "SUCCEEDED") {
      withImmediateTransaction(this.db, (tx) => {
        tx.update(payments)
          .set({
            status: "SUCCEEDED",
            fiberPaymentHash: exec.paymentHash,
            fiberPaymentPreimage: exec.paymentPreimage,
            fiberFeeShannons: exec.feeShannons,
            failureCode: null,
            failureReason: null,
            settledAt: finishedAt,
            updatedAt: finishedAt,
          })
          .where(eq(payments.id, reserve.paymentId))
          .run();
        tx.update(shipments)
          .set({ status: "PAID", updatedAt: finishedAt })
          .where(eq(shipments.id, shipmentId))
          .run();
        appendAuditEvent(
          tx,
          shipmentId,
          "PAYMENT_SUCCEEDED",
          actor,
          `Payment ${reserve.paymentId} settled via ${reserve.mode} (${formatShannonsAsCkb(reserve.amountShannons.toString())} Test CKB, fee ${exec.feeShannons} shannons).`,
          {
            paymentId: reserve.paymentId,
            mode: reserve.mode,
            paymentHash: exec.paymentHash,
            feeShannons: exec.feeShannons,
          },
        );
      });
      const updated = this.getShipment(shipmentId)!;
      return {
        ok: true,
        code: "PAID",
        message: `Payment settled via ${reserve.mode}.`,
        payment: updated.latestPayment ?? undefined,
        shipment: updated,
      };
    }

    if (exec.outcome === "UNCERTAIN") {
      withImmediateTransaction(this.db, (tx) => {
        tx.update(payments)
          .set({
            status: "UNCERTAIN",
            failureCode: "TIMEOUT_UNCERTAIN",
            failureReason: exec.reason,
            updatedAt: finishedAt,
          })
          .where(eq(payments.id, reserve.paymentId))
          .run();
        tx.update(shipments)
          .set({ status: "PAYMENT_UNCERTAIN", updatedAt: finishedAt })
          .where(eq(shipments.id, shipmentId))
          .run();
        appendAuditEvent(
          tx,
          shipmentId,
          "PAYMENT_UNCERTAIN",
          actor,
          exec.reason,
          { paymentId: reserve.paymentId, paymentHash: exec.paymentHash },
        );
      });
      const updated = this.getShipment(shipmentId)!;
      return {
        ok: false,
        code: "UNCERTAIN",
        message: exec.reason,
        payment: updated.latestPayment ?? undefined,
        shipment: updated,
      };
    }

    return markFailed(exec.code, exec.reason);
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
    if (dto.status !== "UNCERTAIN" && dto.status !== "IN_FLIGHT") {
      throw new Error(
        `Only UNCERTAIN or IN_FLIGHT payments can be reconciled (current: ${dto.status}).`,
      );
    }
    if (!dto.fiberPaymentHash) {
      throw new Error(`Payment ${dto.id} has no payment hash to reconcile.`);
    }

    const rail = this.rails[dto.mode];
    const outcome = await rail.reconcilePayment({
      paymentHash: dto.fiberPaymentHash,
    });
    const now = new Date().toISOString();

    if (outcome.outcome === "SUCCEEDED") {
      withImmediateTransaction(this.db, (tx) => {
        tx.update(payments)
          .set({
            status: "SUCCEEDED",
            fiberPaymentPreimage: outcome.paymentPreimage,
            fiberFeeShannons: outcome.feeShannons,
            failureCode: null,
            failureReason: null,
            settledAt: dto.settledAt ?? now,
            reconciledAt: now,
            updatedAt: now,
          })
          .where(eq(payments.id, dto.id))
          .run();
        tx.update(shipments)
          .set({ status: "PAID", updatedAt: now })
          .where(eq(shipments.id, shipmentId))
          .run();
        appendAuditEvent(
          tx,
          shipmentId,
          "PAYMENT_RECONCILED_PAID",
          actor,
          `Reconciled payment ${dto.id} as SUCCEEDED (no duplicate payment sent).`,
          { paymentId: dto.id, paymentHash: dto.fiberPaymentHash },
        );
      });
      const updated = this.getShipment(shipmentId)!;
      return {
        ok: true,
        code: "PAID",
        message: `Reconciled payment ${dto.id} as settled (no second payment was sent).`,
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
          "PAYMENT_RECONCILED_FAILED",
          actor,
          `Reconciled payment ${dto.id} as FAILED: ${outcome.reason}. Safe to retry now.`,
          { paymentId: dto.id, paymentHash: dto.fiberPaymentHash },
        );
      });
      const updated = this.getShipment(shipmentId)!;
      return {
        ok: false,
        code: "FIBER_PAYMENT_FAILED",
        message: `Reconciled payment ${dto.id} as FAILED: ${outcome.reason}. Safe to retry.`,
        payment: updated.latestPayment ?? undefined,
        shipment: updated,
      };
    }

    appendAuditEvent(
      this.db,
      shipmentId,
      "PAYMENT_RECONCILE_STILL_UNCERTAIN",
      actor,
      outcome.reason,
      { paymentId: dto.id, paymentHash: dto.fiberPaymentHash },
    );
    const updated = this.getShipment(shipmentId)!;
    return {
      ok: false,
      code: "UNCERTAIN",
      message: outcome.reason,
      payment: updated.latestPayment ?? undefined,
      shipment: updated,
    };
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
