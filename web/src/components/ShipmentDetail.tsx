import React, { useEffect, useState } from "react";
import {
  formatCents,
  type PaymentAttemptResult,
  type PaymentMode,
  type RecordPodInput,
  type RegisterInvoiceInput,
  type ShipmentDTO,
} from "../../../shared/types";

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
    shipment.deliveryProof?.deliveredAt ?? new Date().toISOString().slice(0, 16),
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
    <div className="shipment-detail">
      <div className="card detail-header">
        <div>
          <div className="detail-header__eyebrow mono">
            {shipment.reference} · {shipment.id}
          </div>
          <h2>
            {shipment.origin} → {shipment.destination}
          </h2>
          <p className="card__sub">
            {shipment.forwarderName} → <strong>{shipment.carrierName}</strong> ({shipment.carrierCountry})
          </p>
        </div>
        <div className="detail-header__right">
          <div className="amount-box">
            <div className="amount-box__eur">
              {formatCents(shipment.agreedAmountCents, shipment.currency)}
            </div>
            <div className="amount-box__ckb mono">
              Test settlement: {shipment.settlementAmountCkb} Test CKB
            </div>
          </div>
          <span className={`badge badge--${shipment.status.toLowerCase()}`}>
            {STATUS_LABELS[shipment.status]}
          </span>
        </div>

        {/* 4-step progress strip */}
        <div className="stepper" aria-label="Shipment workflow progress">
          <div className="step step--done">1. Transport Order</div>
          <div className={`step ${shipment.deliveryProof ? "step--done" : "step--active"}`}>
            2. CMR / POD Proof
          </div>
          <div
            className={`step ${
              invApproved ? "step--done" : shipment.invoice ? "step--warn" : "step--pending"
            }`}
          >
            3. Invoice Match &amp; Approval
          </div>
          <div
            className={`step ${
              isPaid
                ? "step--done"
                : isUncertain
                  ? "step--warn"
                  : isDisputed
                    ? "step--blocked"
                    : "step--pending"
            }`}
          >
            4. Automatic Payout
          </div>
        </div>
      </div>

      {localError && (
        <div className="alert alert--error" role="alert">
          {localError}
        </div>
      )}

      {feedback && (
        <div
          className={`alert ${
            feedback.ok
              ? "alert--ok"
              : feedback.code === "UNCERTAIN"
                ? "alert--warn"
                : "alert--error"
          }`}
          role="status"
        >
          <strong>{feedback.code}:</strong> {feedback.message}
        </div>
      )}

      <div className="two-col">
        {/* Step 2: Delivery Proof */}
        <div className="card">
          <div className="card__header">
            <div>
              <h3>2. Proof of Delivery (CMR / POD)</h3>
              <p className="card__sub">
                Payment stays blocked until delivery is confirmed with CMR/POD reference.
              </p>
            </div>
            {!locked && (
              <button type="button" className="btn btn--xs btn--secondary" onClick={fillSamplePod}>
                Fill Sample CMR
              </button>
            )}
          </div>
          <form onSubmit={handlePodSubmit} className="stack">
            <label className="field">
              <span>CMR / POD Number</span>
              <input
                required
                disabled={locked}
                value={cmrNumber}
                onChange={(e) => setCmrNumber(e.target.value)}
                placeholder="CMR-RO-RS-1001"
              />
            </label>
            <label className="field">
              <span>Delivery Date &amp; Time</span>
              <input
                required
                type="datetime-local"
                disabled={locked}
                value={deliveredAt}
                onChange={(e) => setDeliveredAt(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Signed / Received By</span>
              <input
                required
                disabled={locked}
                value={signedBy}
                onChange={(e) => setSignedBy(e.target.value)}
                placeholder="Receiver name & location"
              />
            </label>
            <label className="field">
              <span>Off-chain Document Hash (optional)</span>
              <input
                disabled={locked}
                value={docHash}
                onChange={(e) => setDocHash(e.target.value)}
                placeholder="sha256:..."
                className="mono"
              />
            </label>
            <label className="field">
              <span>Notes (optional)</span>
              <input
                disabled={locked}
                value={podNotes}
                onChange={(e) => setPodNotes(e.target.value)}
                placeholder="Pallet count, condition..."
              />
            </label>
            <button type="submit" className="btn btn--primary" disabled={busy || locked}>
              {shipment.deliveryProof ? "Update Delivery Proof" : "Record CMR / POD"}
            </button>
          </form>
        </div>

        {/* Step 3: Carrier Invoice & Matching */}
        <div className="card">
          <div className="card__header">
            <div>
              <h3>3. Carrier Invoice &amp; 4-Point Match</h3>
              <p className="card__sub">
                Carrier, order reference, amount, and currency must all match before approval.
              </p>
            </div>
            {!locked && (
              <div className="btn-group">
                <button
                  type="button"
                  className="btn btn--xs btn--secondary"
                  onClick={fillMatchingInvoice}
                >
                  Fill Matching
                </button>
                <button
                  type="button"
                  className="btn btn--xs btn--ghost"
                  onClick={fillMismatchedInvoice}
                >
                  Fill Mismatched (+€140)
                </button>
              </div>
            )}
          </div>
          <form onSubmit={handleInvoiceSubmit} className="stack">
            <div className="form-grid--compact">
              <label className="field">
                <span>Invoice Number</span>
                <input
                  required
                  disabled={locked}
                  value={invNumber}
                  onChange={(e) => setInvNumber(e.target.value)}
                  placeholder="INV-BRE-1001"
                />
              </label>
              <label className="field">
                <span>Order Reference</span>
                <input
                  required
                  disabled={locked}
                  value={invRef}
                  onChange={(e) => setInvRef(e.target.value)}
                  placeholder={shipment.reference}
                />
              </label>
            </div>
            <label className="field">
              <span>Carrier Name on Invoice</span>
              <input
                required
                disabled={locked}
                value={invCarrier}
                onChange={(e) => setInvCarrier(e.target.value)}
                placeholder={shipment.carrierName}
              />
            </label>
            <div className="form-grid--compact">
              <label className="field">
                <span>Invoice Amount</span>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  disabled={locked}
                  value={invAmount}
                  onChange={(e) => setInvAmount(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Currency</span>
                <select
                  disabled={locked}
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
              <label className="field">
                <span>Carrier Fiber Testnet Invoice (`fibt...`)</span>
                <input
                  disabled={locked}
                  value={fiberReq}
                  onChange={(e) => setFiberReq(e.target.value)}
                  placeholder="fibt1..."
                  className="mono"
                />
              </label>
            )}
            <button type="submit" className="btn btn--secondary" disabled={busy || locked}>
              {shipment.invoice ? "Update & Re-Validate Invoice" : "Register & Validate Invoice"}
            </button>
          </form>

          {shipment.invoice && (
            <div className="match-box">
              <div className="match-checks">
                <span className={carrierOk ? "check check--ok" : "check check--bad"}>
                  {carrierOk ? "✓" : "✕"} Carrier
                </span>
                <span className={refOk ? "check check--ok" : "check check--bad"}>
                  {refOk ? "✓" : "✕"} Reference
                </span>
                <span className={amountOk ? "check check--ok" : "check check--bad"}>
                  {amountOk ? "✓" : "✕"} Amount
                </span>
                <span className={currencyOk ? "check check--ok" : "check check--bad"}>
                  {currencyOk ? "✓" : "✕"} Currency
                </span>
              </div>
              {shipment.invoice.mismatchReasons.length > 0 && (
                <ul className="mismatch-list">
                  {shipment.invoice.mismatchReasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              )}
              <div className="approve-row">
                {invApproved ? (
                  <div className="approved-note">
                    ✓ Approved by <strong>{shipment.invoice.approvedBy}</strong> at{" "}
                    {shipment.invoice.approvedAt}
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn--primary"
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
      <div className="two-col">
        <div className="card">
          <div className="card__header">
            <div>
              <h3>4. Payment Settlement &amp; Safety</h3>
              <p className="card__sub">
                Automatically fires once CMR/POD, invoice match, and approval are all met.
              </p>
            </div>
            <a
              className="btn btn--xs btn--secondary"
              href={`/api/shipments/${encodeURIComponent(shipment.id)}/accountant.csv`}
            >
              Download Shipment CSV
            </a>
          </div>

          {shipment.blockingReasons.length > 0 && !isPaid && (
            <div className="alert alert--warn">
              <strong>Currently blocked from payout:</strong>
              <ul className="compact-list">
                {shipment.blockingReasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          )}

          {shipment.latestPayment && (
            <div className="payment-summary">
              <div className="kv">
                <span>Payment ID</span>
                <strong className="mono">{shipment.latestPayment.id}</strong>
              </div>
              <div className="kv">
                <span>Mode</span>
                <strong>{shipment.latestPayment.mode}</strong>
              </div>
              <div className="kv">
                <span>Asset Label</span>
                <strong>{shipment.latestPayment.settlementAssetLabel}</strong>
              </div>
              <div className="kv">
                <span>Status</span>
                <strong className={`text-${shipment.latestPayment.status.toLowerCase()}`}>
                  {shipment.latestPayment.status}
                </strong>
              </div>
              <div className="kv">
                <span>Settlement Amount</span>
                <strong className="mono">
                  {shipment.latestPayment.settlementAmountCkb} Test CKB (
                  {shipment.latestPayment.settlementAmountShannons} shannons)
                </strong>
              </div>
              {shipment.latestPayment.failureReason && (
                <div className="kv">
                  <span>Reason</span>
                  <span>{shipment.latestPayment.failureReason}</span>
                </div>
              )}

              <details className="tech-details">
                <summary>Technical &amp; Privacy Details (Fiber RPC)</summary>
                <div className="tech-details__body mono">
                  <div>payment_hash: {shipment.latestPayment.fiberPaymentHash ?? "—"}</div>
                  <div>payment_preimage: {shipment.latestPayment.fiberPaymentPreimage ?? "—"}</div>
                  <div>fee_shannons: {shipment.latestPayment.fiberFeeShannons ?? "—"}</div>
                  <div>invoice_address: {shipment.latestPayment.fiberInvoiceAddress ?? "—"}</div>
                  <div className="privacy-ok">
                    Privacy check: 0 commercial fields placed in Fiber invoice description
                    (names, route, invoice #, CMR #, and EUR amount remain strictly off-chain).
                  </div>
                </div>
              </details>
            </div>
          )}

          <div className="control-row" style={{ marginTop: "0.75rem" }}>
            {isUncertain && (
              <button
                type="button"
                className="btn btn--primary"
                disabled={busy}
                onClick={onReconcile}
              >
                Reconcile Payment Status (No Re-send)
              </button>
            )}
            <button
              type="button"
              className={`btn ${isPaid ? "btn--ghost" : "btn--secondary"}`}
              disabled={busy}
              onClick={onTriggerPayment}
            >
              {isPaid ? "Test Duplicate Payment Guard" : "Trigger / Retry Payment"}
            </button>
          </div>
        </div>

        {/* Dispute Hold Panel */}
        <div className="card">
          <h3>Dispute Hold</h3>
          <p className="card__sub">
            Pause payout immediately if cargo is damaged, short-delivered, or terms are contested.
          </p>
          {isDisputed ? (
            <div className="stack">
              <div className="alert alert--error">
                <strong>Active Dispute:</strong> {shipment.disputeReason}
              </div>
              <label className="field">
                <span>Resolution Note</span>
                <input
                  value={resolveNote}
                  onChange={(e) => setResolveNote(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn btn--secondary"
                disabled={busy}
                onClick={() => onResolveDispute(resolveNote)}
              >
                Resolve Dispute
              </button>
            </div>
          ) : (
            <div className="stack">
              <label className="field">
                <span>Reason for Dispute Hold</span>
                <input
                  disabled={isPaid}
                  value={disputeReason}
                  onChange={(e) => setDisputeReason(e.target.value)}
                  placeholder="e.g., Damaged pallet reported at Belgrade dock"
                />
              </label>
              <button
                type="button"
                className="btn btn--danger-outline"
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
      <div className="card">
        <h3>Audit Trail</h3>
        <div className="audit-list">
          {shipment.auditEvents.map((ev) => (
            <div key={ev.id} className="audit-row">
              <span className="audit-row__time mono">
                {new Date(ev.createdAt).toLocaleString()}
              </span>
              <span className="audit-row__type mono">{ev.eventType}</span>
              <span className="audit-row__summary">{ev.summary}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
