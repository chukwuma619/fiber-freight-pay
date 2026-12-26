import crypto from "node:crypto";
import { type DatabaseSync } from "node:sqlite";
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
} from "./db.js";
import { type PaymentRail } from "./payment-rail.js";

export interface MatchEvaluation {
  matched: boolean;
  reasons: string[];
}

export function evaluateInvoiceMatch(
  shipment: {
    carrier_name: string;
    reference: string;
    agreed_amount_cents: number;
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

  const normCarrierA = shipment.carrier_name.trim().toLowerCase().replace(/\s+/g, " ");
  const normCarrierB = invoice.carrierName.trim().toLowerCase().replace(/\s+/g, " ");
  if (normCarrierA !== normCarrierB) {
    reasons.push(
      `Carrier mismatch: order has "${shipment.carrier_name}", invoice has "${invoice.carrierName}".`,
    );
  }

  if (shipment.reference.trim() !== invoice.orderReference.trim()) {
    reasons.push(
      `Order reference mismatch: order is "${shipment.reference}", invoice references "${invoice.orderReference}".`,
    );
  }

  if (Math.round(shipment.agreed_amount_cents) !== Math.round(invoice.amountCents)) {
    reasons.push(
      `Amount mismatch: order is ${(shipment.agreed_amount_cents / 100).toFixed(2)}, invoice is ${(invoice.amountCents / 100).toFixed(2)}.`,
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
    private readonly db: DatabaseSync,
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
    return withImmediateTransaction(this.db, () => {
      const current = BigInt(getSetting(this.db, "sim_balance_shannons", "0"));
      const next = current + addShannons;
      setSetting(this.db, "sim_balance_shannons", next.toString());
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
    setSetting(this.db, "sim_timeout_outcome", outcome === "Failed" ? "Failed" : "Success");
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

    withImmediateTransaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO shipments
            (id, reference, forwarder_name, carrier_name, carrier_country, origin, destination,
             agreed_amount_cents, currency, settlement_amount_shannons, eur_to_test_ckb_rate,
             carrier_fiber_pubkey, status, dispute_reason, disputed_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REGISTERED', NULL, NULL, ?, ?)`,
        )
        .run(
          id,
          reference,
          forwarderName,
          carrierName,
          carrierCountry || "Unknown",
          origin,
          destination,
          agreedAmountCents,
          currency,
          settlementShannons.toString(),
          rate,
          input.carrierFiberPubkey?.trim() || null,
          now,
          now,
        );

      appendAuditEvent(
        this.db,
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
      .prepare(`SELECT id FROM shipments ORDER BY created_at DESC`)
      .all() as Array<{ id: string }>;
    return rows.map((r) => this.getShipment(r.id)!);
  }

  getShipment(shipmentId: string): ShipmentDTO | null {
    const row = this.db
      .prepare(`SELECT * FROM shipments WHERE id = ?`)
      .get(shipmentId) as Record<string, unknown> | undefined;
    if (!row) return null;

    const podRow = this.db
      .prepare(`SELECT * FROM delivery_proofs WHERE shipment_id = ?`)
      .get(shipmentId) as Record<string, unknown> | undefined;

    const invRow = this.db
      .prepare(`SELECT * FROM carrier_invoices WHERE shipment_id = ?`)
      .get(shipmentId) as Record<string, unknown> | undefined;

    const payRows = this.db
      .prepare(`SELECT * FROM payments WHERE shipment_id = ? ORDER BY created_at DESC`)
      .all(shipmentId) as Array<Record<string, unknown>>;

    const auditRows = this.db
      .prepare(`SELECT * FROM audit_events WHERE shipment_id = ? ORDER BY id ASC`)
      .all(shipmentId) as Array<Record<string, unknown>>;

    const deliveryProof: DeliveryProofDTO | null = podRow
      ? {
          id: String(podRow.id),
          shipmentId: String(podRow.shipment_id),
          cmrNumber: String(podRow.cmr_number),
          deliveredAt: String(podRow.delivered_at),
          signedBy: String(podRow.signed_by),
          documentHash: (podRow.document_hash as string | null) ?? null,
          notes: (podRow.notes as string | null) ?? null,
          recordedAt: String(podRow.recorded_at),
        }
      : null;

    const invoice: CarrierInvoiceDTO | null = invRow
      ? {
          id: String(invRow.id),
          shipmentId: String(invRow.shipment_id),
          invoiceNumber: String(invRow.invoice_number),
          carrierName: String(invRow.carrier_name),
          orderReference: String(invRow.order_reference),
          amountCents: Number(invRow.amount_cents),
          currency: String(invRow.currency),
          fiberPaymentRequest: (invRow.fiber_payment_request as string | null) ?? null,
          matchStatus: String(invRow.match_status) as "MATCHED" | "MISMATCHED",
          mismatchReasons: JSON.parse(String(invRow.mismatch_reasons_json)) as string[],
          approved: Number(invRow.approved) === 1,
          approvedBy: (invRow.approved_by as string | null) ?? null,
          approvedAt: (invRow.approved_at as string | null) ?? null,
          createdAt: String(invRow.created_at),
          updatedAt: String(invRow.updated_at),
        }
      : null;

    const payments: PaymentDTO[] = payRows.map(mapPaymentRow);
    const latestPayment = payments[0] ?? null;

    const auditEvents: AuditEventDTO[] = auditRows.map((a) => ({
      id: Number(a.id),
      shipmentId: String(a.shipment_id),
      eventType: String(a.event_type),
      actor: String(a.actor),
      summary: String(a.summary),
      details: a.details_json
        ? (JSON.parse(String(a.details_json)) as Record<string, unknown>)
        : null,
      createdAt: String(a.created_at),
    }));

    const status = String(row.status) as ShipmentStatus;
    const blockingReasons: string[] = [];
    if (status === "DISPUTED") {
      blockingReasons.push(`Dispute open: ${(row.dispute_reason as string | null) || "Under review"}`);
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
      blockingReasons.push("Previous payment outcome is uncertain — reconcile before retrying");
    }

    return {
      id: String(row.id),
      reference: String(row.reference),
      forwarderName: String(row.forwarder_name),
      carrierName: String(row.carrier_name),
      carrierCountry: String(row.carrier_country),
      origin: String(row.origin),
      destination: String(row.destination),
      agreedAmountCents: Number(row.agreed_amount_cents),
      currency: String(row.currency),
      settlementAmountShannons: String(row.settlement_amount_shannons),
      settlementAmountCkb: formatShannonsAsCkb(String(row.settlement_amount_shannons)),
      eurToTestCkbRate: String(row.eur_to_test_ckb_rate),
      carrierFiberPubkey: (row.carrier_fiber_pubkey as string | null) ?? null,
      status,
      disputeReason: (row.dispute_reason as string | null) ?? null,
      disputedAt: (row.disputed_at as string | null) ?? null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      deliveryProof,
      invoice,
      latestPayment,
      payments,
      auditEvents,
      blockingReasons,
    };
  }

  private assertNotLockedByPayment(shipmentId: string): void {
    const active = this.db
      .prepare(
        `SELECT id, status FROM payments
         WHERE shipment_id = ? AND status IN ('RESERVED', 'IN_FLIGHT', 'UNCERTAIN', 'SUCCEEDED')`,
      )
      .get(shipmentId) as { id: string; status: string } | undefined;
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

    const shouldAutoPay = withImmediateTransaction(this.db, () => {
      const shipment = this.db
        .prepare(`SELECT id, status FROM shipments WHERE id = ?`)
        .get(shipmentId) as { id: string; status: string } | undefined;
      if (!shipment) throw new Error(`Shipment ${shipmentId} not found.`);
      this.assertNotLockedByPayment(shipmentId);

      const now = new Date().toISOString();
      const existing = this.db
        .prepare(`SELECT id FROM delivery_proofs WHERE shipment_id = ?`)
        .get(shipmentId) as { id: string } | undefined;

      const podId = existing?.id ?? `pod_${crypto.randomUUID().slice(0, 8)}`;
      if (existing) {
        this.db
          .prepare(
            `UPDATE delivery_proofs
             SET cmr_number = ?, delivered_at = ?, signed_by = ?, document_hash = ?, notes = ?, recorded_at = ?
             WHERE shipment_id = ?`,
          )
          .run(
            cmrNumber,
            deliveredAt,
            signedBy,
            input.documentHash?.trim() || null,
            input.notes?.trim() || null,
            now,
            shipmentId,
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO delivery_proofs (id, shipment_id, cmr_number, delivered_at, signed_by, document_hash, notes, recorded_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            podId,
            shipmentId,
            cmrNumber,
            deliveredAt,
            signedBy,
            input.documentHash?.trim() || null,
            input.notes?.trim() || null,
            now,
          );
      }

      if (shipment.status !== "DISPUTED") {
        this.db
          .prepare(`UPDATE shipments SET status = 'DELIVERED', updated_at = ? WHERE id = ?`)
          .run(now, shipmentId);
      }

      appendAuditEvent(
        this.db,
        shipmentId,
        "POD_RECORDED",
        actor,
        `Recorded proof of delivery (CMR ${cmrNumber}), signed by ${signedBy}.`,
        { cmrNumber, deliveredAt, signedBy, documentHash: input.documentHash?.trim() || null },
      );

      const inv = this.db
        .prepare(`SELECT match_status, approved FROM carrier_invoices WHERE shipment_id = ?`)
        .get(shipmentId) as { match_status: string; approved: number } | undefined;

      return (
        shipment.status !== "DISPUTED" &&
        inv?.match_status === "MATCHED" &&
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

    withImmediateTransaction(this.db, () => {
      const shipment = this.db
        .prepare(
          `SELECT id, reference, carrier_name, agreed_amount_cents, currency FROM shipments WHERE id = ?`,
        )
        .get(shipmentId) as
        | {
            id: string;
            reference: string;
            carrier_name: string;
            agreed_amount_cents: number;
            currency: string;
          }
        | undefined;
      if (!shipment) throw new Error(`Shipment ${shipmentId} not found.`);
      this.assertNotLockedByPayment(shipmentId);

      const evaluation = evaluateInvoiceMatch(shipment, {
        carrierName,
        orderReference,
        amountCents,
        currency,
      });
      const matchStatus = evaluation.matched ? "MATCHED" : "MISMATCHED";
      const now = new Date().toISOString();
      const existing = this.db
        .prepare(`SELECT id FROM carrier_invoices WHERE shipment_id = ?`)
        .get(shipmentId) as { id: string } | undefined;
      const invoiceId = existing?.id ?? `inv_${crypto.randomUUID().slice(0, 8)}`;

      // Re-registering an invoice always resets approval until re-checked.
      if (existing) {
        this.db
          .prepare(
            `UPDATE carrier_invoices
             SET invoice_number = ?, carrier_name = ?, order_reference = ?, amount_cents = ?,
                 currency = ?, fiber_payment_request = ?, match_status = ?, mismatch_reasons_json = ?,
                 approved = 0, approved_by = NULL, approved_at = NULL, updated_at = ?
             WHERE shipment_id = ?`,
          )
          .run(
            invoiceNumber,
            carrierName,
            orderReference,
            amountCents,
            currency,
            input.fiberPaymentRequest?.trim() || null,
            matchStatus,
            JSON.stringify(evaluation.reasons),
            now,
            shipmentId,
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO carrier_invoices
              (id, shipment_id, invoice_number, carrier_name, order_reference, amount_cents,
               currency, fiber_payment_request, match_status, mismatch_reasons_json,
               approved, approved_by, approved_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?)`,
          )
          .run(
            invoiceId,
            shipmentId,
            invoiceNumber,
            carrierName,
            orderReference,
            amountCents,
            currency,
            input.fiberPaymentRequest?.trim() || null,
            matchStatus,
            JSON.stringify(evaluation.reasons),
            now,
            now,
          );
      }

      appendAuditEvent(
        this.db,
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
    const shouldAutoPay = withImmediateTransaction(this.db, () => {
      const shipment = this.db
        .prepare(`SELECT id, status FROM shipments WHERE id = ?`)
        .get(shipmentId) as { id: string; status: string } | undefined;
      if (!shipment) throw new Error(`Shipment ${shipmentId} not found.`);

      const invoice = this.db
        .prepare(`SELECT id, invoice_number, match_status, mismatch_reasons_json FROM carrier_invoices WHERE shipment_id = ?`)
        .get(shipmentId) as
        | { id: string; invoice_number: string; match_status: string; mismatch_reasons_json: string }
        | undefined;
      if (!invoice) {
        throw new Error("Register a carrier invoice before approving.");
      }
      if (invoice.match_status !== "MATCHED") {
        const reasons = JSON.parse(invoice.mismatch_reasons_json) as string[];
        throw new Error(
          `Cannot approve mismatched invoice ${invoice.invoice_number}: ${reasons.join(" ")}`,
        );
      }

      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE carrier_invoices
           SET approved = 1, approved_by = ?, approved_at = ?, updated_at = ?
           WHERE shipment_id = ?`,
        )
        .run(actor, now, now, shipmentId);

      appendAuditEvent(
        this.db,
        shipmentId,
        "INVOICE_APPROVED",
        actor,
        `Approved invoice ${invoice.invoice_number} for payout once delivery & dispute checks clear.`,
        { invoiceNumber: invoice.invoice_number },
      );

      const pod = this.db
        .prepare(`SELECT id FROM delivery_proofs WHERE shipment_id = ?`)
        .get(shipmentId) as { id: string } | undefined;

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

    withImmediateTransaction(this.db, () => {
      const shipment = this.db
        .prepare(`SELECT id, status FROM shipments WHERE id = ?`)
        .get(shipmentId) as { id: string; status: string } | undefined;
      if (!shipment) throw new Error(`Shipment ${shipmentId} not found.`);
      if (shipment.status === "PAID") {
        throw new Error("Cannot raise a dispute after payment has already settled.");
      }
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE shipments SET status = 'DISPUTED', dispute_reason = ?, disputed_at = ?, updated_at = ? WHERE id = ?`,
        )
        .run(trimmed, now, now, shipmentId);

      appendAuditEvent(
        this.db,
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
    withImmediateTransaction(this.db, () => {
      const shipment = this.db
        .prepare(`SELECT id, status FROM shipments WHERE id = ?`)
        .get(shipmentId) as { id: string; status: string } | undefined;
      if (!shipment) throw new Error(`Shipment ${shipmentId} not found.`);
      if (shipment.status !== "DISPUTED") {
        throw new Error("Shipment is not currently disputed.");
      }
      const pod = this.db
        .prepare(`SELECT id FROM delivery_proofs WHERE shipment_id = ?`)
        .get(shipmentId) as { id: string } | undefined;
      const nextStatus: ShipmentStatus = pod ? "DELIVERED" : "REGISTERED";
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE shipments SET status = ?, dispute_reason = NULL, disputed_at = NULL, updated_at = ? WHERE id = ?`,
        )
        .run(nextStatus, now, shipmentId);

      appendAuditEvent(
        this.db,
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

    // Phase A: Atomic gate validation & reservation in SQLite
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

    const reserve: ReserveOutcome = withImmediateTransaction(this.db, () => {
      const shipment = this.db
        .prepare(`SELECT * FROM shipments WHERE id = ?`)
        .get(shipmentId) as Record<string, unknown> | undefined;
      if (!shipment) {
        throw new Error(`Shipment ${shipmentId} not found.`);
      }

      const existingActive = this.db
        .prepare(
          `SELECT * FROM payments
           WHERE shipment_id = ? AND status IN ('RESERVED', 'IN_FLIGHT', 'UNCERTAIN', 'SUCCEEDED')
           ORDER BY created_at DESC LIMIT 1`,
        )
        .get(shipmentId) as Record<string, unknown> | undefined;

      if (existingActive) {
        const dto = mapPaymentRow(existingActive);
        appendAuditEvent(
          this.db,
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

      if (String(shipment.status) === "DISPUTED") {
        const msg = `Payment blocked: dispute is open (${String(shipment.dispute_reason ?? "")}).`;
        appendAuditEvent(this.db, shipmentId, "PAYMENT_BLOCKED", actor, msg);
        return {
          reserved: false,
          result: { ok: false, code: "BLOCKED_DISPUTED", message: msg },
        };
      }

      const pod = this.db
        .prepare(`SELECT id FROM delivery_proofs WHERE shipment_id = ?`)
        .get(shipmentId) as { id: string } | undefined;
      if (!pod) {
        const msg = "Payment blocked: missing proof of delivery (CMR/POD).";
        appendAuditEvent(this.db, shipmentId, "PAYMENT_BLOCKED", actor, msg);
        return {
          reserved: false,
          result: { ok: false, code: "BLOCKED_MISSING_POD", message: msg },
        };
      }

      const invoice = this.db
        .prepare(`SELECT * FROM carrier_invoices WHERE shipment_id = ?`)
        .get(shipmentId) as Record<string, unknown> | undefined;
      if (!invoice) {
        const msg = "Payment blocked: carrier invoice has not been registered.";
        appendAuditEvent(this.db, shipmentId, "PAYMENT_BLOCKED", actor, msg);
        return {
          reserved: false,
          result: { ok: false, code: "BLOCKED_MISSING_INVOICE", message: msg },
        };
      }

      if (String(invoice.match_status) !== "MATCHED") {
        const reasons = JSON.parse(String(invoice.mismatch_reasons_json)) as string[];
        const msg = `Payment blocked: invoice mismatch (${reasons.join(" ")}).`;
        appendAuditEvent(this.db, shipmentId, "PAYMENT_BLOCKED", actor, msg);
        return {
          reserved: false,
          result: { ok: false, code: "BLOCKED_INVOICE_MISMATCH", message: msg },
        };
      }

      if (Number(invoice.approved) !== 1) {
        const msg = "Payment blocked: invoice has not been approved.";
        appendAuditEvent(this.db, shipmentId, "PAYMENT_BLOCKED", actor, msg);
        return {
          reserved: false,
          result: { ok: false, code: "BLOCKED_INVOICE_UNAPPROVED", message: msg },
        };
      }

      const paymentId = `pay_${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      const amountStr = String(shipment.settlement_amount_shannons);

      this.db
        .prepare(
          `INSERT INTO payments
            (id, shipment_id, invoice_id, mode, commercial_amount_cents, commercial_currency,
             settlement_asset_label, settlement_amount_shannons, status,
             fiber_payment_hash, fiber_payment_preimage, fiber_invoice_address, fiber_fee_shannons,
             failure_code, failure_reason, created_at, updated_at, settled_at, reconciled_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'RESERVED', NULL, NULL, NULL, NULL, NULL, NULL, ?, ?, NULL, NULL)`,
        )
        .run(
          paymentId,
          shipmentId,
          String(invoice.id),
          activeRail.mode,
          Number(shipment.agreed_amount_cents),
          String(shipment.currency),
          activeRail.assetLabel,
          amountStr,
          now,
          now,
        );

      appendAuditEvent(
        this.db,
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
        providedInvoice: (invoice.fiber_payment_request as string | null) ?? null,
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
      withImmediateTransaction(this.db, () => {
        this.db
          .prepare(
            `UPDATE payments
             SET status = 'FAILED', failure_code = ?, failure_reason = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(code, reason, now, reserve.paymentId);
        this.db
          .prepare(`UPDATE shipments SET status = 'PAYMENT_FAILED', updated_at = ? WHERE id = ?`)
          .run(now, shipmentId);
        appendAuditEvent(this.db, shipmentId, "PAYMENT_FAILED", actor, reason, {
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
    // If process crashes after this point, startup recovery safely marks UNCERTAIN.
    const inFlightAt = new Date().toISOString();
    withImmediateTransaction(this.db, () => {
      this.db
        .prepare(
          `UPDATE payments
           SET status = 'IN_FLIGHT',
               fiber_payment_hash = ?,
               fiber_invoice_address = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(prepared.paymentHash, prepared.invoiceAddress, inFlightAt, reserve.paymentId);
    });

    // Phase B4: Execute payment
    const exec = await activeRail.executePayment({
      invoiceAddress: prepared.invoiceAddress,
      paymentHash: prepared.paymentHash,
      amountShannons: reserve.amountShannons,
    });

    const finishedAt = new Date().toISOString();
    if (exec.outcome === "SUCCEEDED") {
      withImmediateTransaction(this.db, () => {
        this.db
          .prepare(
            `UPDATE payments
             SET status = 'SUCCEEDED',
                 fiber_payment_hash = ?,
                 fiber_payment_preimage = ?,
                 fiber_fee_shannons = ?,
                 failure_code = NULL,
                 failure_reason = NULL,
                 settled_at = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(
            exec.paymentHash,
            exec.paymentPreimage,
            exec.feeShannons,
            finishedAt,
            finishedAt,
            reserve.paymentId,
          );
        this.db
          .prepare(`UPDATE shipments SET status = 'PAID', updated_at = ? WHERE id = ?`)
          .run(finishedAt, shipmentId);
        appendAuditEvent(
          this.db,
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
      withImmediateTransaction(this.db, () => {
        this.db
          .prepare(
            `UPDATE payments
             SET status = 'UNCERTAIN',
                 failure_code = 'TIMEOUT_UNCERTAIN',
                 failure_reason = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(exec.reason, finishedAt, reserve.paymentId);
        this.db
          .prepare(`UPDATE shipments SET status = 'PAYMENT_UNCERTAIN', updated_at = ? WHERE id = ?`)
          .run(finishedAt, shipmentId);
        appendAuditEvent(
          this.db,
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
    const row = (
      paymentId
        ? this.db
            .prepare(`SELECT * FROM payments WHERE id = ? AND shipment_id = ?`)
            .get(paymentId, shipmentId)
        : this.db
            .prepare(
              `SELECT * FROM payments WHERE shipment_id = ? ORDER BY created_at DESC LIMIT 1`,
            )
            .get(shipmentId)
    ) as Record<string, unknown> | undefined;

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
      throw new Error(`Only UNCERTAIN or IN_FLIGHT payments can be reconciled (current: ${dto.status}).`);
    }
    if (!dto.fiberPaymentHash) {
      throw new Error(`Payment ${dto.id} has no payment hash to reconcile.`);
    }

    // Reconcile against the EXACT rail that originally dispatched this payment.
    const rail = this.rails[dto.mode];
    const outcome = await rail.reconcilePayment({ paymentHash: dto.fiberPaymentHash });
    const now = new Date().toISOString();

    if (outcome.outcome === "SUCCEEDED") {
      withImmediateTransaction(this.db, () => {
        this.db
          .prepare(
            `UPDATE payments
             SET status = 'SUCCEEDED',
                 fiber_payment_preimage = ?,
                 fiber_fee_shannons = ?,
                 failure_code = NULL,
                 failure_reason = NULL,
                 settled_at = COALESCE(settled_at, ?),
                 reconciled_at = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(outcome.paymentPreimage, outcome.feeShannons, now, now, now, dto.id);
        this.db
          .prepare(`UPDATE shipments SET status = 'PAID', updated_at = ? WHERE id = ?`)
          .run(now, shipmentId);
        appendAuditEvent(
          this.db,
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
      withImmediateTransaction(this.db, () => {
        this.db
          .prepare(
            `UPDATE payments
             SET status = 'FAILED',
                 failure_code = ?,
                 failure_reason = ?,
                 reconciled_at = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(outcome.code, outcome.reason, now, now, dto.id);
        this.db
          .prepare(`UPDATE shipments SET status = 'PAYMENT_FAILED', updated_at = ? WHERE id = ?`)
          .run(now, shipmentId);
        appendAuditEvent(
          this.db,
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

function mapPaymentRow(row: Record<string, unknown>): PaymentDTO {
  const shannons = String(row.settlement_amount_shannons);
  return {
    id: String(row.id),
    shipmentId: String(row.shipment_id),
    invoiceId: String(row.invoice_id),
    mode: String(row.mode) as PaymentMode,
    commercialAmountCents: Number(row.commercial_amount_cents),
    commercialCurrency: String(row.commercial_currency),
    settlementAssetLabel: String(row.settlement_asset_label),
    settlementAmountShannons: shannons,
    settlementAmountCkb: formatShannonsAsCkb(shannons),
    status: String(row.status) as PaymentDTO["status"],
    fiberPaymentHash: (row.fiber_payment_hash as string | null) ?? null,
    fiberPaymentPreimage: (row.fiber_payment_preimage as string | null) ?? null,
    fiberInvoiceAddress: (row.fiber_invoice_address as string | null) ?? null,
    fiberFeeShannons: (row.fiber_fee_shannons as string | null) ?? null,
    failureCode: (row.failure_code as string | null) ?? null,
    failureReason: (row.failure_reason as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    settledAt: (row.settled_at as string | null) ?? null,
    reconciledAt: (row.reconciled_at as string | null) ?? null,
  };
}
