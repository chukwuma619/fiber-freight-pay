"use client";

import React, { useEffect, useState } from "react";
import {
  formatCents,
  type PaymentAttemptResult,
  type PaymentMode,
  type PaymentStatus,
  type RecordPodInput,
  type RegisterInvoiceInput,
  type ShipmentDTO,
} from "@fiber-freight/shared";

interface ShipmentDetailProps {
  shipment: ShipmentDTO;
  mode: PaymentMode;
  hasCarrierRpc: boolean;
  busy: boolean;
  feedback: PaymentAttemptResult | null;
  onRecordPod: (input: RecordPodInput) => Promise<void>;
  onRegisterInvoice: (input: RegisterInvoiceInput) => Promise<void>;
  onApproveInvoice: () => Promise<void>;
  onRaiseDispute: (reason: string) => Promise<void>;
  onResolveDispute: (note: string) => Promise<void>;
  onTriggerPayment: () => Promise<void>;
  onReconcile: () => Promise<void>;
}

const STATUS_LABELS: Record<ShipmentDTO["status"], string> = {
  REGISTERED: "Awaiting CMR/POD & Invoice",
  DELIVERED: "Delivered (CMR Recorded)",
  DISPUTED: "Disputed — Payment Held",
  PAYMENT_UNCERTAIN: "Payment Uncertain — Reconcile",
  PAYMENT_FAILED: "Payment Failed / Blocked",
  PAID: "Paid",
};

const STATUS_BADGE_CLASSES: Record<ShipmentDTO["status"], string> = {
  REGISTERED: "bg-[#f8fafc] border-[#c1ccd6] text-[#16222c]",
  DELIVERED: "bg-[#e7f4f3] border-[#9ad1cf] text-[#085453]",
  DISPUTED: "bg-[#fdeeee] border-[#e9b1b3] text-[#a3262a]",
  PAYMENT_UNCERTAIN: "bg-[#fff5e3] border-[#efc982] text-[#9a5800]",
  PAYMENT_FAILED: "bg-[#fdeeee] border-[#e9b1b3] text-[#a3262a]",
  PAID: "bg-[#e8f5ee] border-[#a7d7be] text-[#146c43]",
};

const PAYMENT_STATUS_TEXT_CLASSES: Record<PaymentStatus, string> = {
  RESERVED: "text-[#566775]",
  IN_FLIGHT: "text-[#085453]",
  UNCERTAIN: "text-[#9a5800]",
  SUCCEEDED: "text-[#146c43]",
  FAILED: "text-[#a3262a]",
};

const INPUT_CLASS =
  "rounded-[6px] border border-[#c1ccd6] bg-white px-2.5 py-2 text-[13px] text-[#16222c] focus:border-[#0b6e6d] focus:outline-none focus:ring-2 focus:ring-[#0b6e6d]/20 disabled:bg-[#f8fafc] disabled:text-[#566775]";

const CARD_CLASS =
  "rounded-[10px] border border-[#d9e1e8] bg-white p-4 shadow-[0_1px_2px_rgba(16,28,38,0.05)]";

const STEP_BASE =
  "rounded-[7px] border px-2.5 py-[7px] text-center text-[12px] font-semibold";
const STEP_DONE = `${STEP_BASE} border-[#a7d7be] bg-[#e8f5ee] text-[#146c43]`;
const STEP_ACTIVE = `${STEP_BASE} border-[#9ad1cf] bg-[#e7f4f3] text-[#085453]`;
const STEP_WARN = `${STEP_BASE} border-[#efc982] bg-[#fff5e3] text-[#9a5800]`;
const STEP_BLOCKED = `${STEP_BASE} border-[#e9b1b3] bg-[#fdeeee] text-[#a3262a]`;
const STEP_PENDING = `${STEP_BASE} border-[#d9e1e8] bg-[#f8fafc] text-[#566775]`;

export const ShipmentDetail: React.FC<ShipmentDetailProps> = ({
  shipment,
  mode,
  hasCarrierRpc,
  busy,
  feedback,
  onRecordPod,
  onRegisterInvoice,
  onApproveInvoice,
  onRaiseDispute,
  onResolveDispute,
  onTriggerPayment,
  onReconcile,
}) => {
  const [cmrNumber, setCmrNumber] = useState(shipment.deliveryProof?.cmrNumber ?? "");
  const [deliveredAt, setDeliveredAt] = useState(
    shipment.deliveryProof?.deliveredAt?.slice(0, 16) ?? "",
  );
  const [signedBy, setSignedBy] = useState(shipment.deliveryProof?.signedBy ?? "");
  const [docHash, setDocHash] = useState(shipment.deliveryProof?.documentHash ?? "");
  const [podNotes, setPodNotes] = useState(shipment.deliveryProof?.notes ?? "");

  const [invNumber, setInvNumber] = useState(shipment.invoice?.invoiceNumber ?? "");
  const [invCarrier, setInvCarrier] = useState(shipment.invoice?.carrierName ?? "");
  const [invRef, setInvRef] = useState(shipment.invoice?.orderReference ?? "");
  const [invAmount, setInvAmount] = useState(
    shipment.invoice ? (shipment.invoice.amountCents / 100).toFixed(2) : "",
  );
  const [invCurrency, setInvCurrency] = useState(shipment.invoice?.currency ?? "EUR");
  const [fiberReq, setFiberReq] = useState(shipment.invoice?.fiberPaymentRequest ?? "");

  const [disputeReason, setDisputeReason] = useState("");
  const [resolveNote, setResolveNote] = useState("Verified with carrier and warehouse.");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    setCmrNumber(shipment.deliveryProof?.cmrNumber ?? "");
    setDeliveredAt(
      shipment.deliveryProof?.deliveredAt
        ? shipment.deliveryProof.deliveredAt.slice(0, 16)
        : new Date().toISOString().slice(0, 16),
    );
    setSignedBy(shipment.deliveryProof?.signedBy ?? "");
    setDocHash(shipment.deliveryProof?.documentHash ?? "");
    setPodNotes(shipment.deliveryProof?.notes ?? "");
    setInvNumber(shipment.invoice?.invoiceNumber ?? "");
    setInvCarrier(shipment.invoice?.carrierName ?? "");
    setInvRef(shipment.invoice?.orderReference ?? "");
    setInvAmount(
      shipment.invoice ? (shipment.invoice.amountCents / 100).toFixed(2) : "",
    );
    setInvCurrency(shipment.invoice?.currency ?? shipment.currency);
    setFiberReq(shipment.invoice?.fiberPaymentRequest ?? "");
    setLocalError(null);
  }, [shipment.id, shipment.deliveryProof?.id, shipment.invoice?.id, shipment.invoice?.updatedAt]);

  const fillSamplePod = () => {
    setCmrNumber(`CMR-RO-RS-${shipment.reference.slice(-4)}`);
    setDeliveredAt(new Date().toISOString().slice(0, 16));
    setSignedBy("Marko Petrović (Warehouse Receiver, Belgrade)");
    setDocHash("sha256:9f4b2c71a8e0d3145b22a11c88e9a01f");
    setPodNotes("Delivered intact, 24 Euro-pallets received.");
  };

  const fillMatchingInvoice = () => {
    setInvNumber(`INV-BRE-${shipment.reference.slice(-4)}`);
    setInvCarrier(shipment.carrierName);
    setInvRef(shipment.reference);
    setInvAmount((shipment.agreedAmountCents / 100).toFixed(2));
    setInvCurrency(shipment.currency);
    setLocalError(null);
  };

  const fillMismatchedInvoice = () => {
    setInvNumber(`INV-BRE-${shipment.reference.slice(-4)}-ERR`);
    setInvCarrier(shipment.carrierName);
    setInvRef(shipment.reference);
    setInvAmount(((shipment.agreedAmountCents + 14000) / 100).toFixed(2));
    setInvCurrency(shipment.currency);
    setLocalError(null);
  };

  const locked =
    shipment.latestPayment?.status === "SUCCEEDED" ||
    shipment.latestPayment?.status === "UNCERTAIN" ||
    shipment.latestPayment?.status === "IN_FLIGHT";

  const invMatched = shipment.invoice?.matchStatus === "MATCHED";
  const invApproved = Boolean(shipment.invoice?.approved);
  const isPaid = shipment.status === "PAID";
  const isUncertain = shipment.status === "PAYMENT_UNCERTAIN";
  const isDisputed = shipment.status === "DISPUTED";

  // 4-point visual match status for registered invoice
  const carrierOk =
    shipment.invoice &&
    shipment.invoice.carrierName.trim().toLowerCase().replace(/\s+/g, " ") ===
      shipment.carrierName.trim().toLowerCase().replace(/\s+/g, " ");
  const refOk =
    shipment.invoice &&
    shipment.invoice.orderReference.trim() === shipment.reference.trim();
  const amountOk =
    shipment.invoice &&
    shipment.invoice.amountCents === shipment.agreedAmountCents;
  const currencyOk =
    shipment.invoice &&
    shipment.invoice.currency.trim().toUpperCase() ===
      shipment.currency.trim().toUpperCase();

  const handlePodSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    try {
      await onRecordPod({
        cmrNumber,
        deliveredAt: new Date(deliveredAt).toISOString(),
        signedBy,
        documentHash: docHash || null,
        notes: podNotes || null,
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleInvoiceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const cents = Math.round(Number(invAmount) * 100);
    if (!Number.isFinite(cents) || cents <= 0) {
      setLocalError("Enter a valid positive invoice amount.");
      return;
    }
    try {
      await onRegisterInvoice({
        invoiceNumber: invNumber,
        carrierName: invCarrier,
        orderReference: invRef,
        amountCents: cents,
        currency: invCurrency,
        fiberPaymentRequest: fiberReq.trim() || null,
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex flex-col gap-3.5">
      <div className={`${CARD_CLASS} grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]`}>
        <div>
          <div className="mb-0.5 font-mono text-[0.9em] text-[#566775]">
            {shipment.reference} · {shipment.id}
          </div>
          <h2 className="mt-0 mb-1 text-[18px] font-bold">
            {shipment.origin} → {shipment.destination}
          </h2>
          <p className="m-0 text-[13px] text-[#566775]">
            {shipment.forwarderName} → <strong>{shipment.carrierName}</strong> ({shipment.carrierCountry})
          </p>
        </div>
        <div className="flex flex-col items-start gap-1.5 sm:items-end sm:text-right">
          <div>
            <div className="text-[20px] font-extrabold tabular-nums">
              {formatCents(shipment.agreedAmountCents, shipment.currency)}
            </div>
            <div className="font-mono text-[12px] text-[#566775]">
              Test settlement: {shipment.settlementAmountCkb} Test CKB
            </div>
          </div>
          <span
            className={`inline-block rounded-full border px-2.5 py-[3px] text-[11px] font-bold ${STATUS_BADGE_CLASSES[shipment.status]}`}
          >
            {STATUS_LABELS[shipment.status]}
          </span>
        </div>

        {/* 4-step progress strip */}
        <div
          className="col-span-full mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4"
          aria-label="Shipment workflow progress"
        >
          <div className={STEP_DONE}>1. Transport Order</div>
          <div className={shipment.deliveryProof ? STEP_DONE : STEP_ACTIVE}>
            2. CMR / POD Proof
          </div>
          <div
            className={
              invApproved ? STEP_DONE : shipment.invoice ? STEP_WARN : STEP_PENDING
            }
          >
            3. Invoice Match &amp; Approval
          </div>
          <div
            className={
              isPaid
                ? STEP_DONE
                : isUncertain
                  ? STEP_WARN
                  : isDisputed
                    ? STEP_BLOCKED
                    : STEP_PENDING
            }
          >
            4. Automatic Payout
          </div>
        </div>
      </div>

      {localError && (
        <div
          className="rounded-[8px] border border-[#e9b1b3] bg-[#fdeeee] px-3 py-2.5 text-[13px] text-[#a3262a]"
          role="alert"
        >
          {localError}
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-[8px] border px-3 py-2.5 text-[13px] ${
            feedback.ok
              ? "border-[#a7d7be] bg-[#e8f5ee] text-[#146c43]"
              : feedback.code === "UNCERTAIN"
                ? "border-[#efc982] bg-[#fff5e3] text-[#9a5800]"
                : "border-[#e9b1b3] bg-[#fdeeee] text-[#a3262a]"
          }`}
          role="status"
        >
          <strong>{feedback.code}:</strong> {feedback.message}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
        {/* Step 2: Delivery Proof */}
        <div className={CARD_CLASS}>
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="mt-0 mb-1 text-[15px] font-bold">
                2. Proof of Delivery (CMR / POD)
              </h3>
              <p className="m-0 text-[13px] text-[#566775]">
                Payment stays blocked until delivery is confirmed with CMR/POD reference.
              </p>
            </div>
            {!locked && (
              <button
                type="button"
                className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#c1ccd6] bg-[#f8fafc] px-[9px] py-1 text-[12px] font-semibold text-[#16222c] transition-colors hover:bg-[#eef2f6]"
                onClick={fillSamplePod}
              >
                Fill Sample CMR
              </button>
            )}
          </div>
          <form onSubmit={handlePodSubmit} className="flex flex-col gap-2.5">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold text-[#566775]">
                CMR / POD Number
              </span>
              <input
                required
                disabled={locked}
                className={INPUT_CLASS}
                value={cmrNumber}
                onChange={(e) => setCmrNumber(e.target.value)}
                placeholder="CMR-RO-RS-1001"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold text-[#566775]">
                Delivery Date &amp; Time
              </span>
              <input
                required
                type="datetime-local"
                disabled={locked}
                className={INPUT_CLASS}
                value={deliveredAt}
                onChange={(e) => setDeliveredAt(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold text-[#566775]">
                Signed / Received By
              </span>
              <input
                required
                disabled={locked}
                className={INPUT_CLASS}
                value={signedBy}
                onChange={(e) => setSignedBy(e.target.value)}
                placeholder="Receiver name & location"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold text-[#566775]">
                Off-chain Document Hash (optional)
              </span>
              <input
                disabled={locked}
                className={`${INPUT_CLASS} font-mono`}
                value={docHash}
                onChange={(e) => setDocHash(e.target.value)}
                placeholder="sha256:..."
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold text-[#566775]">
                Notes (optional)
              </span>
              <input
                disabled={locked}
                className={INPUT_CLASS}
                value={podNotes}
                onChange={(e) => setPodNotes(e.target.value)}
                placeholder="Pallet count, condition..."
              />
            </label>
            <button
              type="submit"
              className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#0b6e6d] bg-[#0b6e6d] px-3.5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[#085453] disabled:cursor-not-allowed disabled:opacity-55"
              disabled={busy || locked}
            >
              {shipment.deliveryProof ? "Update Delivery Proof" : "Record CMR / POD"}
            </button>
          </form>
        </div>

        {/* Step 3: Carrier Invoice & Matching */}
        <div className={CARD_CLASS}>
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="mt-0 mb-1 text-[15px] font-bold">
                3. Carrier Invoice &amp; 4-Point Match
              </h3>
              <p className="m-0 text-[13px] text-[#566775]">
                Carrier, order reference, amount, and currency must all match before approval.
              </p>
            </div>
            {!locked && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#c1ccd6] bg-[#f8fafc] px-[9px] py-1 text-[12px] font-semibold text-[#16222c] transition-colors hover:bg-[#eef2f6]"
                  onClick={fillMatchingInvoice}
                >
                  Fill Matching
                </button>
                <button
                  type="button"
                  className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#c1ccd6] bg-white/70 px-[9px] py-1 text-[12px] font-semibold text-[#16222c] transition-colors hover:bg-[#f8fafc]"
                  onClick={fillMismatchedInvoice}
                >
                  Fill Mismatched (+€140)
                </button>
              </div>
            )}
          </div>
          <form onSubmit={handleInvoiceSubmit} className="flex flex-col gap-2.5">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-semibold text-[#566775]">
                  Invoice Number
                </span>
                <input
                  required
                  disabled={locked}
                  className={INPUT_CLASS}
                  value={invNumber}
                  onChange={(e) => setInvNumber(e.target.value)}
                  placeholder="INV-BRE-1001"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-semibold text-[#566775]">
                  Order Reference
                </span>
                <input
                  required
                  disabled={locked}
                  className={INPUT_CLASS}
                  value={invRef}
                  onChange={(e) => setInvRef(e.target.value)}
                  placeholder={shipment.reference}
                />
              </label>
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold text-[#566775]">
                Carrier Name on Invoice
              </span>
              <input
                required
                disabled={locked}
                className={INPUT_CLASS}
                value={invCarrier}
                onChange={(e) => setInvCarrier(e.target.value)}
                placeholder={shipment.carrierName}
              />
            </label>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-semibold text-[#566775]">
                  Invoice Amount
                </span>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  disabled={locked}
                  className={INPUT_CLASS}
                  value={invAmount}
                  onChange={(e) => setInvAmount(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-semibold text-[#566775]">
                  Currency
                </span>
                <select
                  disabled={locked}
                  className={INPUT_CLASS}
                  value={invCurrency}
                  onChange={(e) => setInvCurrency(e.target.value)}
                >
                  <option value="EUR">EUR</option>
                  <option value="USD">USD</option>
                  <option value="RON">RON</option>
                  <option value="RSD">RSD</option>
                </select>
              </label>
            </div>
            {mode === "FIBER_TESTNET" && !hasCarrierRpc && (
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-semibold text-[#566775]">
                  Carrier Fiber Testnet Invoice (`fibt...`)
                </span>
                <input
                  disabled={locked}
                  className={`${INPUT_CLASS} font-mono`}
                  value={fiberReq}
                  onChange={(e) => setFiberReq(e.target.value)}
                  placeholder="fibt1..."
                />
              </label>
            )}
            <button
              type="submit"
              className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#c1ccd6] bg-[#f8fafc] px-3.5 py-2 text-[13px] font-semibold text-[#16222c] transition-colors hover:bg-[#eef2f6] disabled:cursor-not-allowed disabled:opacity-55"
              disabled={busy || locked}
            >
              {shipment.invoice ? "Update & Re-Validate Invoice" : "Register & Validate Invoice"}
            </button>
          </form>

          {shipment.invoice && (
            <div className="mt-3 border-t border-[#d9e1e8] pt-3">
              <div className="flex flex-wrap gap-2">
                <span
                  className={`rounded-full px-[9px] py-[3px] text-[12px] font-bold ${
                    carrierOk
                      ? "bg-[#e8f5ee] text-[#146c43]"
                      : "bg-[#fdeeee] text-[#a3262a]"
                  }`}
                >
                  {carrierOk ? "✓" : "✕"} Carrier
                </span>
                <span
                  className={`rounded-full px-[9px] py-[3px] text-[12px] font-bold ${
                    refOk
                      ? "bg-[#e8f5ee] text-[#146c43]"
                      : "bg-[#fdeeee] text-[#a3262a]"
                  }`}
                >
                  {refOk ? "✓" : "✕"} Reference
                </span>
                <span
                  className={`rounded-full px-[9px] py-[3px] text-[12px] font-bold ${
                    amountOk
                      ? "bg-[#e8f5ee] text-[#146c43]"
                      : "bg-[#fdeeee] text-[#a3262a]"
                  }`}
                >
                  {amountOk ? "✓" : "✕"} Amount
                </span>
                <span
                  className={`rounded-full px-[9px] py-[3px] text-[12px] font-bold ${
                    currencyOk
                      ? "bg-[#e8f5ee] text-[#146c43]"
                      : "bg-[#fdeeee] text-[#a3262a]"
                  }`}
                >
                  {currencyOk ? "✓" : "✕"} Currency
                </span>
              </div>
              {shipment.invoice.mismatchReasons.length > 0 && (
                <ul className="mt-1.5 mb-0 list-disc pl-[18px] text-[13px] text-[#a3262a]">
                  {shipment.invoice.mismatchReasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              )}
              <div className="mt-2.5">
                {invApproved ? (
                  <div className="text-[12px] text-[#146c43]">
                    ✓ Approved by <strong>{shipment.invoice.approvedBy}</strong> at{" "}
                    {shipment.invoice.approvedAt}
                  </div>
                ) : (
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#0b6e6d] bg-[#0b6e6d] px-3.5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[#085453] disabled:cursor-not-allowed disabled:opacity-55"
                    disabled={busy || !invMatched || locked}
                    onClick={onApproveInvoice}
                  >
                    {shipment.deliveryProof && !isDisputed
                      ? "Approve Invoice & Auto-Pay"
                      : "Approve Invoice"}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Step 4: Payment, Controls & Dispute Hold */}
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
        <div className={CARD_CLASS}>
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="mt-0 mb-1 text-[15px] font-bold">
                4. Payment Settlement &amp; Safety
              </h3>
              <p className="m-0 text-[13px] text-[#566775]">
                Automatically fires once CMR/POD, invoice match, and approval are all met.
              </p>
            </div>
            <a
              className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#c1ccd6] bg-[#f8fafc] px-[9px] py-1 text-[12px] font-semibold text-[#16222c] no-underline transition-colors hover:bg-[#eef2f6]"
              href={`/api/shipments/${encodeURIComponent(shipment.id)}/accountant.csv`}
            >
              Download Shipment CSV
            </a>
          </div>

          {shipment.blockingReasons.length > 0 && !isPaid && (
            <div className="mb-3 rounded-[8px] border border-[#efc982] bg-[#fff5e3] px-3 py-2.5 text-[13px] text-[#9a5800]">
              <strong>Currently blocked from payout:</strong>
              <ul className="mt-1.5 mb-0 list-disc pl-[18px]">
                {shipment.blockingReasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          )}

          {shipment.latestPayment && (
            <div className="flex flex-col gap-1.5 rounded-[8px] border border-[#d9e1e8] bg-[#f8fafc] p-2.5">
              <div className="flex justify-between gap-3 text-[12px]">
                <span>Payment ID</span>
                <strong className="font-mono text-[0.9em]">
                  {shipment.latestPayment.id}
                </strong>
              </div>
              <div className="flex justify-between gap-3 text-[12px]">
                <span>Mode</span>
                <strong>{shipment.latestPayment.mode}</strong>
              </div>
              <div className="flex justify-between gap-3 text-[12px]">
                <span>Asset Label</span>
                <strong>{shipment.latestPayment.settlementAssetLabel}</strong>
              </div>
              <div className="flex justify-between gap-3 text-[12px]">
                <span>Status</span>
                <strong
                  className={PAYMENT_STATUS_TEXT_CLASSES[shipment.latestPayment.status]}
                >
                  {shipment.latestPayment.status}
                </strong>
              </div>
              <div className="flex justify-between gap-3 text-[12px]">
                <span>Settlement Amount</span>
                <strong className="font-mono text-[0.9em]">
                  {shipment.latestPayment.settlementAmountCkb} Test CKB (
                  {shipment.latestPayment.settlementAmountShannons} shannons)
                </strong>
              </div>
              {shipment.latestPayment.failureReason && (
                <div className="flex justify-between gap-3 text-[12px]">
                  <span>Reason</span>
                  <span>{shipment.latestPayment.failureReason}</span>
                </div>
              )}

              <details className="mt-1.5 text-[12px]">
                <summary className="cursor-pointer font-semibold text-[#0b6e6d]">
                  Technical &amp; Privacy Details (Fiber RPC)
                </summary>
                <div className="mt-1.5 flex flex-col gap-1 break-all rounded-[6px] border border-[#d9e1e8] bg-white p-2 font-mono text-[0.9em]">
                  <div>payment_hash: {shipment.latestPayment.fiberPaymentHash ?? "—"}</div>
                  <div>payment_preimage: {shipment.latestPayment.fiberPaymentPreimage ?? "—"}</div>
                  <div>fee_shannons: {shipment.latestPayment.fiberFeeShannons ?? "—"}</div>
                  <div>invoice_address: {shipment.latestPayment.fiberInvoiceAddress ?? "—"}</div>
                  <div className="mt-1 font-sans font-semibold text-[#146c43]">
                    Privacy check: 0 commercial fields placed in Fiber invoice description
                    (names, route, invoice #, CMR #, and EUR amount remain strictly off-chain).
                  </div>
                </div>
              </details>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {isUncertain && (
              <button
                type="button"
                className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#0b6e6d] bg-[#0b6e6d] px-3.5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[#085453] disabled:cursor-not-allowed disabled:opacity-55"
                disabled={busy}
                onClick={onReconcile}
              >
                Reconcile Payment Status (No Re-send)
              </button>
            )}
            <button
              type="button"
              className={`inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#c1ccd6] px-3.5 py-2 text-[13px] font-semibold text-[#16222c] transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                isPaid
                  ? "bg-white/70 hover:bg-[#f8fafc]"
                  : "bg-[#f8fafc] hover:bg-[#eef2f6]"
              }`}
              disabled={busy}
              onClick={onTriggerPayment}
            >
              {isPaid ? "Test Duplicate Payment Guard" : "Trigger / Retry Payment"}
            </button>
          </div>
        </div>

        {/* Dispute Hold Panel */}
        <div className={CARD_CLASS}>
          <h3 className="mt-0 mb-1 text-[15px] font-bold">Dispute Hold</h3>
          <p className="mt-0 mb-3 text-[13px] text-[#566775]">
            Pause payout immediately if cargo is damaged, short-delivered, or terms are contested.
          </p>
          {isDisputed ? (
            <div className="flex flex-col gap-2.5">
              <div className="rounded-[8px] border border-[#e9b1b3] bg-[#fdeeee] px-3 py-2.5 text-[13px] text-[#a3262a]">
                <strong>Active Dispute:</strong> {shipment.disputeReason}
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-semibold text-[#566775]">
                  Resolution Note
                </span>
                <input
                  className={INPUT_CLASS}
                  value={resolveNote}
                  onChange={(e) => setResolveNote(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#c1ccd6] bg-[#f8fafc] px-3.5 py-2 text-[13px] font-semibold text-[#16222c] transition-colors hover:bg-[#eef2f6] disabled:cursor-not-allowed disabled:opacity-55"
                disabled={busy}
                onClick={() => onResolveDispute(resolveNote)}
              >
                Resolve Dispute
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-semibold text-[#566775]">
                  Reason for Dispute Hold
                </span>
                <input
                  disabled={isPaid}
                  className={INPUT_CLASS}
                  value={disputeReason}
                  onChange={(e) => setDisputeReason(e.target.value)}
                  placeholder="e.g., Damaged pallet reported at Belgrade dock"
                />
              </label>
              <button
                type="button"
                className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#e9b1b3] bg-[#fdeeee] px-3.5 py-2 text-[13px] font-semibold text-[#a3262a] transition-colors hover:bg-[#fbdcdc] disabled:cursor-not-allowed disabled:opacity-55"
                disabled={busy || isPaid || !disputeReason.trim()}
                onClick={async () => {
                  await onRaiseDispute(disputeReason);
                  setDisputeReason("");
                }}
              >
                Raise Dispute (Block Payment)
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Audit Log */}
      <div className={CARD_CLASS}>
        <h3 className="mt-0 mb-1 text-[15px] font-bold">Audit Trail</h3>
        <div className="mt-2 flex flex-col gap-1.5">
          {shipment.auditEvents.map((ev) => (
            <div
              key={ev.id}
              className="grid grid-cols-1 gap-0.5 rounded-[6px] bg-[#f8fafc] px-2 py-1.5 text-[12px] md:grid-cols-[165px_210px_1fr] md:gap-2.5"
            >
              <span className="font-mono text-[0.9em] text-[#566775]">
                {new Date(ev.createdAt).toLocaleString()}
              </span>
              <span className="font-mono text-[0.9em] font-bold text-[#085453]">
                {ev.eventType}
              </span>
              <span>{ev.summary}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
