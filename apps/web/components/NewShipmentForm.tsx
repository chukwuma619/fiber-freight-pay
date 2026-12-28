"use client";

import React, { useEffect, useState } from "react";
import {
  computeTestCkbShannonsFromCents,
  formatShannonsAsCkb,
  type CreateShipmentInput,
} from "@fiber-freight/shared";
import {
  BTN_GHOST,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CARD_CLASS,
  INPUT_CLASS,
  LABEL_CLASS,
} from "../lib/ui";

interface NewShipmentFormProps {
  rate: string;
  busy: boolean;
  hasExistingShipments?: boolean;
  onCancel?: () => void;
  onCreate: (input: CreateShipmentInput) => Promise<void>;
}

function makeOrderRef(): string {
  const num = String(Math.floor(1000 + Math.random() * 9000));
  return `TO-2026-RO-RS-${num}`;
}

export const NewShipmentForm: React.FC<NewShipmentFormProps> = ({
  rate,
  busy,
  hasExistingShipments = false,
  onCancel,
  onCreate,
}) => {
  const [reference, setReference] = useState("TO-2026-RO-RS-1001");
  const [forwarderName, setForwarderName] = useState("");
  const [carrierName, setCarrierName] = useState("");
  const [carrierCountry, setCarrierCountry] = useState("Serbia (Non-EU)");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [amountEur, setAmountEur] = useState("1850.00");
  const [currency, setCurrency] = useState("EUR");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReference(makeOrderRef());
  }, []);

  const loadSample = () => {
    setReference(makeOrderRef());
    setForwarderName("Danube Freight Forwarding SRL (Romania)");
    setCarrierName("Balkan Road Express DOO (Serbia)");
    setCarrierCountry("Serbia (Non-EU)");
    setOrigin("Bucharest, RO");
    setDestination("Belgrade, RS");
    setAmountEur("1850.00");
    setCurrency("EUR");
    setError(null);
  };

  let previewCkb = "0";
  const parsed = Number(amountEur);
  if (Number.isFinite(parsed) && parsed > 0) {
    try {
      previewCkb = formatShannonsAsCkb(
        computeTestCkbShannonsFromCents(Math.round(parsed * 100), rate).toString(),
      );
    } catch {
      previewCkb = "?";
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cents = Math.round(Number(amountEur) * 100);
    if (!Number.isFinite(cents) || cents <= 0) {
      setError("Please enter a valid positive amount.");
      return;
    }
    try {
      await onCreate({
        reference,
        forwarderName,
        carrierName,
        carrierCountry,
        origin,
        destination,
        agreedAmountCents: cents,
        currency,
      });
      setReference(makeOrderRef());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className={CARD_CLASS}>
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
        <div>
          <h1 className="m-0 text-[18px] font-semibold tracking-[-0.015em] text-slate-900">
            New transport order
          </h1>
          <p className="m-0 mt-1 text-[13px] text-slate-500">
            Commercial rates and company names stay off-chain.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={BTN_SECONDARY}
            disabled={busy}
            onClick={loadSample}
          >
            Load sample order
          </button>
          {hasExistingShipments && onCancel && (
            <button
              type="button"
              className={BTN_GHOST}
              onClick={onCancel}
              disabled={busy}
            >
              Cancel
            </button>
          )}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="p-6">
        {error && (
          <div
            className="mb-5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] text-rose-700"
            role="alert"
          >
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className={LABEL_CLASS}>Order reference</span>
            <input
              required
              className={`${INPUT_CLASS} font-mono`}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="TO-2026-RO-RS-1001"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={LABEL_CLASS}>Carrier jurisdiction</span>
            <input
              required
              className={INPUT_CLASS}
              value={carrierCountry}
              onChange={(e) => setCarrierCountry(e.target.value)}
              placeholder="Serbia (Non-EU)"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={LABEL_CLASS}>Forwarder (payer)</span>
            <input
              required
              className={INPUT_CLASS}
              value={forwarderName}
              onChange={(e) => setForwarderName(e.target.value)}
              placeholder="Danube Freight Forwarding SRL"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={LABEL_CLASS}>Carrier (payee)</span>
            <input
              required
              className={INPUT_CLASS}
              value={carrierName}
              onChange={(e) => setCarrierName(e.target.value)}
              placeholder="Balkan Road Express DOO"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={LABEL_CLASS}>Origin</span>
            <input
              required
              className={INPUT_CLASS}
              value={origin}
              onChange={(e) => setOrigin(e.target.value)}
              placeholder="Bucharest, RO"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={LABEL_CLASS}>Destination</span>
            <input
              required
              className={INPUT_CLASS}
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="Belgrade, RS"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={LABEL_CLASS}>Agreed amount</span>
            <input
              required
              type="number"
              step="0.01"
              min="0.01"
              className={`${INPUT_CLASS} tabular-nums`}
              value={amountEur}
              onChange={(e) => setAmountEur(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={LABEL_CLASS}>Currency</span>
            <select
              className={INPUT_CLASS}
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              <option value="EUR">EUR</option>
              <option value="USD">USD</option>
              <option value="RON">RON</option>
              <option value="RSD">RSD</option>
            </select>
          </label>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
          <div className="text-[13px] text-slate-500">
            Est. settlement:{" "}
            <span className="font-mono font-medium tabular-nums text-slate-900">
              {previewCkb} Test CKB
            </span>{" "}
            · not real EUR
          </div>
          <button type="submit" className={BTN_PRIMARY} disabled={busy}>
            Create order
          </button>
        </div>
      </form>
    </div>
  );
};
