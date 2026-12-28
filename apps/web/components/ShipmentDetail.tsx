"use client";

import React, { useEffect, useState } from "react";
import {
  evaluateInvoiceMatch,
  formatCents,
  type PaymentAttemptResult,
  type PaymentMode,
  type RecordPodInput,
  type RegisterInvoiceInput,
  type ShipmentDTO,
} from "@fiber-freight/shared";
import {
  BTN_DANGER,
  BTN_GHOST,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CARD_CLASS,
  INPUT_CLASS,
  LABEL_CLASS,
  STATUS_BADGE_CLASSES,
  STATUS_LABELS,
} from "../lib/ui";
import { InvoiceQrCode } from "./InvoiceQrCode";

type StepNum = 1 | 2 | 3 | 4;

interface ShipmentDetailProps {
  shipment: ShipmentDTO;
  paymentMode: PaymentMode;
  busy: boolean;
  feedback: PaymentAttemptResult | null;
  onDismissFeedback: () => void;
  onRecordPod: (input: RecordPodInput) => Promise<void>;
  onRegisterInvoice: (input: RegisterInvoiceInput) => Promise<void>;
  onApproveInvoice: () => Promise<void>;
  onRaiseDispute: (reason: string) => Promise<void>;
  onResolveDispute: (note: string) => Promise<void>;
  onTriggerPayment: () => Promise<void>;
  onReconcile: () => Promise<void>;
  onCancelInvoice: () => Promise<void>;
  onSimulatePayInvoice: () => Promise<void>;
}

function getRecommendedStep(s: ShipmentDTO): StepNum {
  if (
    s.status === "PAID" ||
    s.status === "AWAITING_PAYMENT" ||
    s.status === "PAYMENT_UNCERTAIN" ||
    s.status === "PAYMENT_FAILED" ||
    s.status === "DISPUTED"
  ) {
    return 4;
  }
  if (!s.deliveryProof) return 2;
  if (!s.invoice || !s.invoice.approved) return 3;
  return 4;
}

export const ShipmentDetail: React.FC<ShipmentDetailProps> = ({
  shipment,
  paymentMode,
  busy,
  feedback,
  onDismissFeedback,
  onRecordPod,
  onRegisterInvoice,
  onApproveInvoice,
  onRaiseDispute,
  onResolveDispute,
  onTriggerPayment,
  onReconcile,
  onCancelInvoice,
  onSimulatePayInvoice,
}) => {
  const [activeStep, setActiveStep] = useState<StepNum>(() =>
    getRecommendedStep(shipment),
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [cmrNumber, setCmrNumber] = useState(
    shipment.deliveryProof?.cmrNumber ?? "",
  );
  const [deliveredAt, setDeliveredAt] = useState(
    shipment.deliveryProof?.deliveredAt?.slice(0, 16) ?? "",
  );
  const [signedBy, setSignedBy] = useState(
    shipment.deliveryProof?.signedBy ?? "",
  );
  const [docHash, setDocHash] = useState(
    shipment.deliveryProof?.documentHash ?? "",
  );
  const [podNotes, setPodNotes] = useState(shipment.deliveryProof?.notes ?? "");

  const [invNumber, setInvNumber] = useState(
    shipment.invoice?.invoiceNumber ?? "",
  );
  const [invCarrier, setInvCarrier] = useState(
    shipment.invoice?.carrierName ?? "",
  );
  const [invRef, setInvRef] = useState(
    shipment.invoice?.orderReference ?? "",
  );
  const [invAmount, setInvAmount] = useState(
    shipment.invoice ? (shipment.invoice.amountCents / 100).toFixed(2) : "",
  );
  const [invCurrency, setInvCurrency] = useState(
    shipment.invoice?.currency ?? "EUR",
  );

  const [disputeReason, setDisputeReason] = useState("");
  const [resolveNote, setResolveNote] = useState(
    "Verified with carrier and warehouse.",
  );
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
    setLocalError(null);
  }, [
    shipment.id,
    shipment.deliveryProof?.id,
    shipment.invoice?.id,
    shipment.invoice?.updatedAt,
    shipment.currency,
  ]);

  useEffect(() => {
    setActiveStep(getRecommendedStep(shipment));
  }, [
    shipment.id,
    shipment.status,
    shipment.deliveryProof?.id,
    shipment.invoice?.id,
    shipment.invoice?.approved,
  ]);

  const handleCopy = async (key: string, value: string | null | undefined) => {
    if (!value || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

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
    shipment.latestPayment?.status === "AWAITING_PAYMENT" ||
    shipment.latestPayment?.status === "UNCERTAIN" ||
    shipment.latestPayment?.status === "IN_FLIGHT";

  const invMatched = shipment.invoice?.matchStatus === "MATCHED";
  const invApproved = Boolean(shipment.invoice?.approved);
  const isPaid = shipment.status === "PAID";
  const isAwaitingPayment = shipment.status === "AWAITING_PAYMENT";
  const isUncertain = shipment.status === "PAYMENT_UNCERTAIN";
  const isDisputed = shipment.status === "DISPUTED";

  const matchEval = shipment.invoice
    ? evaluateInvoiceMatch(shipment, shipment.invoice)
    : null;
  const carrierOk = matchEval?.checks.carrier ?? false;
  const refOk = matchEval?.checks.reference ?? false;
  const amountOk = matchEval?.checks.amount ?? false;
  const currencyOk = matchEval?.checks.currency ?? false;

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
      setLocalError("Enter a valid positive amount.");
      return;
    }
    try {
      await onRegisterInvoice({
        invoiceNumber: invNumber,
        carrierName: invCarrier,
        orderReference: invRef,
        amountCents: cents,
        currency: invCurrency,
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  };

  const truncateMiddle = (val: string | null | undefined, start = 14, end = 10) => {
    if (!val) return "—";
    if (val.length <= start + end + 3) return val;
    return `${val.slice(0, start)}…${val.slice(-end)}`;
  };

  const steps: Array<{
    num: StepNum;
    label: string;
    state: "done" | "error" | "pending";
  }> = [
    { num: 1, label: "Order", state: "done" },
    {
      num: 2,
      label: "Delivery (CMR)",
      state: shipment.deliveryProof ? "done" : "pending",
    },
    {
      num: 3,
      label: "Invoice",
      state: invApproved
        ? "done"
        : shipment.invoice && !invMatched
          ? "error"
          : "pending",
    },
    {
      num: 4,
      label: "Settlement",
      state: isPaid
        ? "done"
        : isDisputed || shipment.status === "PAYMENT_FAILED"
          ? "error"
          : "pending",
    },
  ];

  const prePayoutChecks = [
    {
      label: "Delivery proof (CMR) recorded",
      ok: Boolean(shipment.deliveryProof),
      targetStep: 2 as StepNum,
      actionLabel: "Add CMR",
    },
    {
      label: "4-point invoice match passed",
      ok: invMatched,
      targetStep: 3 as StepNum,
      actionLabel: shipment.invoice ? "Fix invoice" : "Add invoice",
    },
    {
      label: "Finance approval completed",
      ok: invApproved,
      targetStep: 3 as StepNum,
      actionLabel: "Approve",
    },
    {
      label: "No active dispute hold",
      ok: !isDisputed,
      targetStep: null,
      actionLabel: "",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Order Header + Minimal Horizontal Step Tabs */}
      <div className={`${CARD_CLASS} overflow-hidden`}>
        <div className="flex flex-wrap items-start justify-between gap-4 px-6 pt-6 pb-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="m-0 text-[20px] font-semibold tracking-[-0.02em] text-slate-900">
                {shipment.origin} → {shipment.destination}
              </h1>
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-medium ${STATUS_BADGE_CLASSES[shipment.status]}`}
              >
                {STATUS_LABELS[shipment.status]}
              </span>
            </div>
            <p className="m-0 mt-1.5 text-[13px] text-slate-500">
              <span className="font-mono text-slate-600">{shipment.reference}</span>
              {" · "}
              {shipment.forwarderName} → {shipment.carrierName}
            </p>
          </div>

          <div className="text-left sm:text-right">
            <div className="text-[22px] font-semibold tracking-[-0.02em] tabular-nums text-slate-900">
              {formatCents(shipment.agreedAmountCents, shipment.currency)}
            </div>
            <div className="mt-0.5 font-mono text-[12px] tabular-nums text-slate-500">
              {shipment.settlementAmountCkb} Test CKB
            </div>
          </div>
        </div>

        <nav
          className="flex gap-1 overflow-x-auto border-t border-slate-100 px-6"
          aria-label="Order steps"
        >
          {steps.map((st) => {
            const isActive = activeStep === st.num;
            return (
              <button
                key={st.num}
                type="button"
                aria-current={isActive ? "step" : undefined}
                onClick={() => setActiveStep(st.num)}
                className={`btn-press relative flex shrink-0 cursor-pointer items-center gap-2 border-0 bg-transparent px-3 py-3.5 text-[13px] font-medium ${
                  isActive
                    ? "text-teal-700"
                    : "text-slate-500 hover:text-slate-900"
                }`}
              >
                <span
                  className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold ${
                    st.state === "done"
                      ? "bg-emerald-100 text-emerald-700"
                      : st.state === "error"
                        ? "bg-rose-100 text-rose-700"
                        : isActive
                          ? "bg-teal-700 text-white"
                          : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {st.state === "done"
                    ? "✓"
                    : st.state === "error"
                      ? "!"
                      : st.num}
                </span>
                <span>{st.label}</span>
                {isActive && (
                  <span
                    className="absolute right-0 bottom-0 left-0 h-[2px] rounded-t bg-teal-700"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Actionable inline alerts only */}
      {isDisputed && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-6 py-4">
          <div className="text-[14px] font-semibold text-rose-800">
            Dispute hold active
          </div>
          <p className="m-0 mt-1 text-[13px] text-rose-700">
            {shipment.disputeReason}
          </p>
          <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
            <input
              className={`${INPUT_CLASS} flex-1`}
              value={resolveNote}
              onChange={(e) => setResolveNote(e.target.value)}
              aria-label="Resolution note"
            />
            <button
              type="button"
              className={BTN_PRIMARY}
              disabled={busy}
              onClick={() => onResolveDispute(resolveNote)}
            >
              Resolve dispute
            </button>
          </div>
        </div>
      )}

      {localError && (
        <div
          className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700"
          role="alert"
        >
          <span>{localError}</span>
          <button
            type="button"
            className="cursor-pointer border-0 bg-transparent px-1 text-[16px] leading-none text-rose-500 hover:text-rose-800"
            onClick={() => setLocalError(null)}
            aria-label="Dismiss error"
          >
            ×
          </button>
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-[13px] ${
            feedback.ok
              ? feedback.code === "AWAITING_PAYMENT"
                ? "border-sky-200 bg-sky-50 text-sky-800"
                : "border-emerald-200 bg-emerald-50 text-emerald-800"
              : feedback.code === "UNCERTAIN" || feedback.code === "AWAITING_PAYMENT"
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
          role="status"
          aria-live="polite"
        >
          <span>
            <strong className="font-semibold">{feedback.code}:</strong>{" "}
            {feedback.message}
          </span>
          <button
            type="button"
            className="cursor-pointer border-0 bg-transparent px-1 text-[16px] leading-none opacity-60 hover:opacity-100"
            onClick={onDismissFeedback}
            aria-label="Dismiss notification"
          >
            ×
          </button>
        </div>
      )}

      {/* Single Focused Step Card */}
      <div className={CARD_CLASS}>
        {activeStep === 1 && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 px-6 py-5">
              <div>
                <h2 className="m-0 text-[16px] font-semibold text-slate-900">
                  Transport order
                </h2>
                <p className="m-0 mt-0.5 text-[13px] text-slate-500">
                  Commercial terms stored off-chain in local SQLite.
                </p>
              </div>
              <button
                type="button"
                className={BTN_SECONDARY}
                onClick={() => setActiveStep(2)}
              >
                Continue to delivery →
              </button>
            </div>
            <dl className="grid grid-cols-1 gap-x-8 gap-y-5 p-6 text-[13px] sm:grid-cols-2">
              <div>
                <dt className="text-slate-500">Order reference</dt>
                <dd className="m-0 mt-1 font-mono font-medium text-slate-900">
                  {shipment.reference}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Route</dt>
                <dd className="m-0 mt-1 font-medium text-slate-900">
                  {shipment.origin} → {shipment.destination}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Forwarder (payer)</dt>
                <dd className="m-0 mt-1 text-slate-900">
                  {shipment.forwarderName}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Carrier (payee)</dt>
                <dd className="m-0 mt-1 text-slate-900">
                  {shipment.carrierName} ({shipment.carrierCountry})
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Agreed amount</dt>
                <dd className="m-0 mt-1 font-mono font-medium tabular-nums text-slate-900">
                  {formatCents(shipment.agreedAmountCents, shipment.currency)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Testnet settlement</dt>
                <dd className="m-0 mt-1 font-mono tabular-nums text-slate-900">
                  {shipment.settlementAmountCkb} Test CKB (rate {shipment.eurToTestCkbRate})
                </dd>
              </div>
            </dl>
          </div>
        )}

        {activeStep === 2 && (
          <div>
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
              <div>
                <h2 className="m-0 text-[16px] font-semibold text-slate-900">
                  Delivery proof (CMR)
                </h2>
                <p className="m-0 mt-0.5 text-[13px] text-slate-500">
                  Payout remains locked until delivery is confirmed.
                </p>
              </div>
              {!locked && (
                <button
                  type="button"
                  className={BTN_SECONDARY}
                  onClick={fillSamplePod}
                >
                  Fill sample
                </button>
              )}
            </div>

            {locked && shipment.deliveryProof ? (
              <dl className="grid grid-cols-1 gap-x-8 gap-y-5 p-6 text-[13px] sm:grid-cols-2">
                <div>
                  <dt className="text-slate-500">CMR number</dt>
                  <dd className="m-0 mt-1 font-mono font-medium text-slate-900">
                    {shipment.deliveryProof.cmrNumber}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Delivered at</dt>
                  <dd className="m-0 mt-1 text-slate-900">
                    {new Date(shipment.deliveryProof.deliveredAt).toLocaleString()}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Received by</dt>
                  <dd className="m-0 mt-1 text-slate-900">
                    {shipment.deliveryProof.signedBy}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Document hash</dt>
                  <dd className="m-0 mt-1 break-all font-mono text-[12px] text-slate-700">
                    {shipment.deliveryProof.documentHash ?? "—"}
                  </dd>
                </div>
                {shipment.deliveryProof.notes && (
                  <div className="sm:col-span-2">
                    <dt className="text-slate-500">Notes</dt>
                    <dd className="m-0 mt-1 text-slate-900">
                      {shipment.deliveryProof.notes}
                    </dd>
                  </div>
                )}
              </dl>
            ) : (
              <form onSubmit={handlePodSubmit} className="p-6">
                <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5">
                    <span className={LABEL_CLASS}>CMR / POD number</span>
                    <input
                      required
                      className={`${INPUT_CLASS} font-mono`}
                      value={cmrNumber}
                      onChange={(e) => setCmrNumber(e.target.value)}
                      placeholder="CMR-RO-RS-1001"
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className={LABEL_CLASS}>Delivered at</span>
                    <input
                      required
                      type="datetime-local"
                      className={INPUT_CLASS}
                      value={deliveredAt}
                      onChange={(e) => setDeliveredAt(e.target.value)}
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className={LABEL_CLASS}>Received by</span>
                    <input
                      required
                      className={INPUT_CLASS}
                      value={signedBy}
                      onChange={(e) => setSignedBy(e.target.value)}
                      placeholder="Receiver name & location"
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className={LABEL_CLASS}>Document hash (optional)</span>
                    <input
                      className={`${INPUT_CLASS} font-mono`}
                      value={docHash}
                      onChange={(e) => setDocHash(e.target.value)}
                      placeholder="sha256:..."
                    />
                  </label>
                  <label className="flex flex-col gap-1.5 sm:col-span-2">
                    <span className={LABEL_CLASS}>Notes (optional)</span>
                    <input
                      className={INPUT_CLASS}
                      value={podNotes}
                      onChange={(e) => setPodNotes(e.target.value)}
                      placeholder="Pallet count, condition..."
                    />
                  </label>
                </div>
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
                  <button
                    type="button"
                    className={BTN_GHOST}
                    onClick={() => setActiveStep(3)}
                  >
                    Skip to invoice →
                  </button>
                  <button type="submit" className={BTN_PRIMARY} disabled={busy}>
                    {shipment.deliveryProof
                      ? "Update delivery proof"
                      : "Save delivery proof"}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {activeStep === 3 && (
          <div>
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
              <div>
                <h2 className="m-0 text-[16px] font-semibold text-slate-900">
                  Carrier invoice
                </h2>
                <p className="m-0 mt-0.5 text-[13px] text-slate-500">
                  Matches carrier, reference, amount, and currency before payout.
                </p>
              </div>
              {!locked && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={BTN_SECONDARY}
                    onClick={fillMatchingInvoice}
                  >
                    Fill matching
                  </button>
                  <button
                    type="button"
                    className={BTN_SECONDARY}
                    onClick={fillMismatchedInvoice}
                  >
                    Test mismatch
                  </button>
                </div>
              )}
            </div>

            {locked && shipment.invoice ? (
              <dl className="grid grid-cols-1 gap-x-8 gap-y-5 p-6 text-[13px] sm:grid-cols-2">
                <div>
                  <dt className="text-slate-500">Invoice number</dt>
                  <dd className="m-0 mt-1 font-mono font-medium text-slate-900">
                    {shipment.invoice.invoiceNumber}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Order reference</dt>
                  <dd className="m-0 mt-1 font-mono text-slate-900">
                    {shipment.invoice.orderReference}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Carrier</dt>
                  <dd className="m-0 mt-1 text-slate-900">
                    {shipment.invoice.carrierName}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Amount</dt>
                  <dd className="m-0 mt-1 font-mono font-medium tabular-nums text-slate-900">
                    {formatCents(shipment.invoice.amountCents, shipment.invoice.currency)}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-slate-500">Approval</dt>
                  <dd className="m-0 mt-1 text-slate-900">
                    Matched · Approved by {shipment.invoice.approvedBy} on{" "}
                    {shipment.invoice.approvedAt
                      ? new Date(shipment.invoice.approvedAt).toLocaleString()
                      : "—"}
                  </dd>
                </div>
              </dl>
            ) : (
              <div className="p-6">
                <form onSubmit={handleInvoiceSubmit}>
                  <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
                    <label className="flex flex-col gap-1.5">
                      <span className={LABEL_CLASS}>Invoice number</span>
                      <input
                        required
                        className={`${INPUT_CLASS} font-mono`}
                        value={invNumber}
                        onChange={(e) => setInvNumber(e.target.value)}
                        placeholder="INV-BRE-1001"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className={LABEL_CLASS}>Order reference</span>
                      <input
                        required
                        className={`${INPUT_CLASS} font-mono`}
                        value={invRef}
                        onChange={(e) => setInvRef(e.target.value)}
                        placeholder={shipment.reference}
                      />
                    </label>
                    <label className="flex flex-col gap-1.5 sm:col-span-2">
                      <span className={LABEL_CLASS}>Carrier name</span>
                      <input
                        required
                        className={INPUT_CLASS}
                        value={invCarrier}
                        onChange={(e) => setInvCarrier(e.target.value)}
                        placeholder={shipment.carrierName}
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className={LABEL_CLASS}>Amount</span>
                      <input
                        required
                        type="number"
                        step="0.01"
                        min="0.01"
                        className={`${INPUT_CLASS} tabular-nums`}
                        value={invAmount}
                        onChange={(e) => setInvAmount(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className={LABEL_CLASS}>Currency</span>
                      <select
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
                  <div className="mt-5 flex justify-end">
                    <button
                      type="submit"
                      className={invMatched && !invApproved ? BTN_SECONDARY : BTN_PRIMARY}
                      disabled={busy}
                    >
                      {shipment.invoice ? "Update & re-validate" : "Validate invoice"}
                    </button>
                  </div>
                </form>

                {shipment.invoice && (
                  <div className="mt-6 border-t border-slate-100 pt-5">
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]">
                      {[
                        { label: "Carrier", ok: carrierOk },
                        { label: "Reference", ok: refOk },
                        { label: "Amount", ok: amountOk },
                        { label: "Currency", ok: currencyOk },
                      ].map((check) => (
                        <span
                          key={check.label}
                          className={`inline-flex items-center gap-1.5 font-medium ${
                            check.ok ? "text-emerald-700" : "text-rose-700"
                          }`}
                        >
                          <span aria-hidden="true">{check.ok ? "✓" : "✕"}</span>
                          {check.label}
                        </span>
                      ))}
                    </div>

                    {shipment.invoice.mismatchReasons.length > 0 && (
                      <ul className="mt-3 mb-0 list-disc space-y-1 pl-5 text-[13px] text-rose-700">
                        {shipment.invoice.mismatchReasons.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                      </ul>
                    )}

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                      {invApproved ? (
                        <span className="text-[13px] font-medium text-emerald-700">
                          Approved by {shipment.invoice.approvedBy}
                        </span>
                      ) : (
                        <>
                          <span className="text-[13px] text-slate-500">
                            {invMatched
                              ? shipment.deliveryProof && !isDisputed
                                ? "All checks pass. Approving generates a Fiber invoice & QR code for Fiber Studio."
                                : "Match passed. Invoice can be generated once CMR and disputes clear."
                              : "Resolve mismatches to enable approval."}
                          </span>
                          <button
                            type="button"
                            className={BTN_PRIMARY}
                            disabled={busy || !invMatched}
                            onClick={onApproveInvoice}
                          >
                            {shipment.deliveryProof && !isDisputed
                              ? "Approve & generate invoice"
                              : "Approve invoice"}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeStep === 4 && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 px-6 py-5">
              <div>
                <h2 className="m-0 text-[16px] font-semibold text-slate-900">
                  Settlement
                </h2>
                <p className="m-0 mt-0.5 text-[13px] text-slate-500">
                  Generates a single Fiber invoice per transport order for Fiber Studio payment.
                </p>
              </div>
              <a
                className={BTN_SECONDARY}
                href={`/api/shipments/${encodeURIComponent(shipment.id)}/accountant.csv`}
              >
                Download CSV
              </a>
            </div>

            <div className="p-6">
              {isPaid && shipment.latestPayment ? (
                <div>
                  <div className="flex flex-wrap items-end justify-between gap-4 pb-5">
                    <div>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[12px] font-medium text-emerald-700">
                        ✓ Paid off-chain
                      </span>
                      <div className="mt-2 text-[28px] font-semibold tracking-[-0.025em] tabular-nums text-slate-900">
                        {formatCents(
                          shipment.latestPayment.commercialAmountCents,
                          shipment.latestPayment.commercialCurrency,
                        )}
                      </div>
                    </div>
                    <div className="text-left sm:text-right">
                      <div className="font-mono text-[15px] font-medium tabular-nums text-slate-900">
                        {shipment.latestPayment.settlementAmountCkb} Test CKB
                      </div>
                      <div className="text-[12px] text-slate-500">
                        {shipment.latestPayment.fiberFeeShannons !== null
                          ? `Network fee: ${shipment.latestPayment.fiberFeeShannons} shannons`
                          : "Settled via Fiber Studio"}
                      </div>
                    </div>
                  </div>

                  <dl className="divide-y divide-slate-100 border-t border-b border-slate-100 text-[13px]">
                    <div className="flex flex-wrap items-center justify-between gap-2 py-3">
                      <dt className="text-slate-500">Payment ID</dt>
                      <dd className="m-0 font-mono text-slate-900">
                        {shipment.latestPayment.id}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 py-3">
                      <dt className="text-slate-500">Settled</dt>
                      <dd className="m-0 text-slate-900">
                        {shipment.latestPayment.settledAt
                          ? new Date(shipment.latestPayment.settledAt).toLocaleString()
                          : "—"}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 py-3">
                      <dt className="text-slate-500">Payment hash</dt>
                      <dd className="m-0 flex items-center gap-2">
                        <span
                          className="font-mono text-[12px] text-slate-800"
                          title={shipment.latestPayment.fiberPaymentHash ?? undefined}
                        >
                          {truncateMiddle(shipment.latestPayment.fiberPaymentHash)}
                        </span>
                        {shipment.latestPayment.fiberPaymentHash && (
                          <button
                            type="button"
                            className={BTN_GHOST}
                            onClick={() =>
                              void handleCopy(
                                "hash",
                                shipment.latestPayment?.fiberPaymentHash,
                              )
                            }
                          >
                            {copiedKey === "hash" ? "Copied" : "Copy"}
                          </button>
                        )}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 py-3">
                      <dt className="text-slate-500">Preimage</dt>
                      <dd className="m-0 flex items-center gap-2">
                        {shipment.latestPayment.fiberPaymentPreimage ? (
                          <>
                            <span
                              className="font-mono text-[12px] text-slate-800"
                              title={shipment.latestPayment.fiberPaymentPreimage}
                            >
                              {truncateMiddle(shipment.latestPayment.fiberPaymentPreimage)}
                            </span>
                            <button
                              type="button"
                              className={BTN_GHOST}
                              onClick={() =>
                                void handleCopy(
                                  "preimage",
                                  shipment.latestPayment?.fiberPaymentPreimage,
                                )
                              }
                            >
                              {copiedKey === "preimage" ? "Copied" : "Copy"}
                            </button>
                          </>
                        ) : (
                          <span className="text-[12px] text-slate-500">
                            Held by carrier node
                          </span>
                        )}
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-[12px] text-slate-500">
                      Privacy: 0 commercial fields included in the Fiber invoice.
                    </span>
                    <button
                      type="button"
                      className={BTN_SECONDARY}
                      disabled={busy}
                      onClick={onTriggerPayment}
                    >
                      Test duplicate guard
                    </button>
                  </div>
                </div>
              ) : isAwaitingPayment && shipment.latestPayment?.fiberInvoiceAddress ? (
                <div>
                  <div className="flex flex-wrap items-end justify-between gap-4 pb-5">
                    <div>
                      <span className="inline-flex items-center gap-2 rounded-full bg-sky-50 px-2.5 py-0.5 text-[12px] font-medium text-sky-700">
                        <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />
                        Awaiting Fiber Studio payment
                      </span>
                      <div className="mt-2 text-[28px] font-semibold tracking-[-0.025em] tabular-nums text-slate-900">
                        {formatCents(
                          shipment.latestPayment.commercialAmountCents,
                          shipment.latestPayment.commercialCurrency,
                        )}
                      </div>
                    </div>
                    <div className="text-left sm:text-right">
                      <div className="font-mono text-[15px] font-medium tabular-nums text-slate-900">
                        {shipment.latestPayment.settlementAmountCkb} Test CKB
                      </div>
                      <div className="text-[12px] text-slate-500">
                        Exact invoice amount ({shipment.latestPayment.mode})
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 items-start gap-6 border-t border-b border-slate-100 py-6 md:grid-cols-[auto_1fr]">
                    <div className="flex justify-center md:justify-start">
                      <InvoiceQrCode
                        value={shipment.latestPayment.fiberInvoiceAddress}
                        size={264}
                        title={`Fiber invoice QR code for ${shipment.reference}`}
                      />
                    </div>

                    <div className="min-w-0 space-y-4">
                      <div>
                        <h3 className="m-0 text-[15px] font-semibold text-slate-900">
                          Scan with Fiber Studio to pay
                        </h3>
                        <p className="m-0 mt-1 text-[13px] text-slate-500">
                          Scan this QR code in the Fiber Studio app, or copy the
                          Bech32m invoice below to pay from your Fiber wallet.
                          Settlement is detected automatically.
                        </p>
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-medium text-slate-600">
                            Fiber testnet invoice
                          </span>
                          <button
                            type="button"
                            className={BTN_SECONDARY}
                            onClick={() =>
                              void handleCopy(
                                "invoice",
                                shipment.latestPayment?.fiberInvoiceAddress,
                              )
                            }
                          >
                            {copiedKey === "invoice" ? "Copied" : "Copy invoice"}
                          </button>
                        </div>
                        <div className="select-all break-all rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-[12px] leading-relaxed text-slate-800">
                          {shipment.latestPayment.fiberInvoiceAddress}
                        </div>
                      </div>

                      <dl className="grid grid-cols-1 gap-2 text-[12px] sm:grid-cols-2">
                        <div className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-3 py-2 sm:flex-col sm:items-start sm:gap-0.5">
                          <dt className="text-slate-500">Payment ID</dt>
                          <dd className="m-0 font-mono text-slate-800">
                            {shipment.latestPayment.id}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-3 py-2 sm:flex-col sm:items-start sm:gap-0.5">
                          <dt className="text-slate-500">Payment hash</dt>
                          <dd className="m-0 flex items-center gap-1.5">
                            <span
                              className="font-mono text-slate-800"
                              title={shipment.latestPayment.fiberPaymentHash ?? undefined}
                            >
                              {truncateMiddle(
                                shipment.latestPayment.fiberPaymentHash,
                                10,
                                8,
                              )}
                            </span>
                            {shipment.latestPayment.fiberPaymentHash && (
                              <button
                                type="button"
                                className="cursor-pointer border-0 bg-transparent p-0 text-[11px] font-medium text-teal-700 hover:text-teal-800"
                                onClick={() =>
                                  void handleCopy(
                                    "hash",
                                    shipment.latestPayment?.fiberPaymentHash,
                                  )
                                }
                              >
                                {copiedKey === "hash" ? "Copied" : "Copy"}
                              </button>
                            )}
                          </dd>
                        </div>
                      </dl>

                      <p className="m-0 text-[12px] text-slate-500">
                        Privacy: 0 commercial fields included in the Fiber invoice.
                      </p>
                    </div>
                  </div>

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-2 text-[12px] text-slate-500">
                      <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />
                      Checking carrier node automatically…
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className={BTN_SECONDARY}
                        disabled={busy}
                        onClick={onReconcile}
                      >
                        Check status
                      </button>
                      <button
                        type="button"
                        className={BTN_DANGER}
                        disabled={busy}
                        onClick={onCancelInvoice}
                      >
                        Cancel invoice
                      </button>
                      {paymentMode === "SIMULATED" &&
                        shipment.latestPayment.mode === "SIMULATED" && (
                          <button
                            type="button"
                            className={BTN_PRIMARY}
                            disabled={busy}
                            onClick={onSimulatePayInvoice}
                          >
                            Simulate Fiber Studio payment
                          </button>
                        )}
                    </div>
                  </div>
                </div>
              ) : isUncertain && shipment.latestPayment ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-5">
                  <div className="text-[14px] font-semibold text-amber-900">
                    Payment status uncertain
                  </div>
                  <p className="m-0 mt-1 text-[13px] text-amber-800">
                    {shipment.latestPayment.failureReason ??
                      "Reconcile by payment hash to check outcome without sending twice."}
                  </p>
                  <div className="mt-4">
                    <button
                      type="button"
                      className={BTN_PRIMARY}
                      disabled={busy}
                      onClick={onReconcile}
                    >
                      Reconcile payment
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <ul className="m-0 list-none divide-y divide-slate-100 p-0">
                    {prePayoutChecks.map((check) => (
                      <li
                        key={check.label}
                        className="flex flex-wrap items-center justify-between gap-2 py-3 text-[13px]"
                      >
                        <span className="flex items-center gap-2.5">
                          <span
                            className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold ${
                              check.ok
                                ? "bg-emerald-100 text-emerald-700"
                                : "bg-slate-100 text-slate-400"
                            }`}
                          >
                            {check.ok ? "✓" : "·"}
                          </span>
                          <span
                            className={check.ok ? "text-slate-900" : "text-slate-500"}
                          >
                            {check.label}
                          </span>
                        </span>
                        {!check.ok && check.targetStep && (
                          <button
                            type="button"
                            className={BTN_GHOST}
                            onClick={() => setActiveStep(check.targetStep)}
                          >
                            {check.actionLabel} →
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>

                  {shipment.latestPayment?.failureReason && (
                    <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700">
                      {shipment.latestPayment.failureReason}
                    </div>
                  )}

                  <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
                    <button
                      type="button"
                      className={BTN_PRIMARY}
                      disabled={busy}
                      onClick={onTriggerPayment}
                    >
                      Generate Fiber invoice
                    </button>
                  </div>
                </div>
              )}

              {shipment.latestPayment && (
                <div className="mt-4 border-t border-slate-100 pt-4">
                  <details className="disclosure">
                    <summary className="text-[12px] font-medium text-slate-500 hover:text-slate-900">
                      Technical details (Fiber RPC)
                    </summary>
                    <div className="mt-3 space-y-1.5 break-all rounded-lg bg-slate-50 p-3.5 font-mono text-[11px] text-slate-600">
                      <div>asset: {shipment.latestPayment.settlementAssetLabel}</div>
                      <div>shannons: {shipment.latestPayment.settlementAmountShannons}</div>
                      <div>hash: {shipment.latestPayment.fiberPaymentHash ?? "—"}</div>
                      <div>preimage: {shipment.latestPayment.fiberPaymentPreimage ?? "—"}</div>
                      <div>invoice: {shipment.latestPayment.fiberInvoiceAddress ?? "—"}</div>
                    </div>
                  </details>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Subtle collapsible secondary actions */}
      <div className={`${CARD_CLASS} divide-y divide-slate-100`}>
        <div className="px-6 py-3.5">
          <details className="disclosure w-full">
            <summary className="text-[13px] font-medium text-slate-600 hover:text-slate-900">
              Activity log ({shipment.auditEvents.length})
            </summary>
            <div className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
              {shipment.auditEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="grid grid-cols-1 gap-1 py-2.5 text-[12px] sm:grid-cols-[160px_1fr]"
                >
                  <span className="tabular-nums text-slate-400">
                    {new Date(ev.createdAt).toLocaleString()}
                  </span>
                  <span className="text-slate-700">{ev.summary}</span>
                </div>
              ))}
            </div>
          </details>
        </div>

        {!isDisputed && !isPaid && !isAwaitingPayment && (
          <div className="px-6 py-3.5">
            <details className="disclosure w-full">
              <summary className="text-[13px] font-medium text-slate-600 hover:text-slate-900">
                Raise dispute hold
              </summary>
              <div className="mt-3 flex flex-col gap-2.5 border-t border-slate-100 pt-3 sm:flex-row">
                <input
                  className={`${INPUT_CLASS} flex-1`}
                  value={disputeReason}
                  onChange={(e) => setDisputeReason(e.target.value)}
                  placeholder="Reason (e.g., damaged pallet at delivery)"
                  aria-label="Reason for dispute hold"
                />
                <button
                  type="button"
                  className={BTN_DANGER}
                  disabled={busy || !disputeReason.trim()}
                  onClick={async () => {
                    await onRaiseDispute(disputeReason);
                    setDisputeReason("");
                  }}
                >
                  Hold payment
                </button>
              </div>
            </details>
          </div>
        )}
      </div>
    </div>
  );
};
