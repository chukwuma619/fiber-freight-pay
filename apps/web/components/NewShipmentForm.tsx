"use client";

import React, { useEffect, useState } from "react";
import {
  computeTestCkbShannonsFromCents,
  formatShannonsAsCkb,
  type CreateShipmentInput,
} from "@fiber-freight/shared";

interface NewShipmentFormProps {
  rate: string;
  busy: boolean;
  onCreate: (input: CreateShipmentInput) => Promise<void>;
}

function makeOrderRef(): string {
  const num = String(Math.floor(1000 + Math.random() * 9000));
  return `TO-2026-RO-RS-${num}`;
}

export const NewShipmentForm: React.FC<NewShipmentFormProps> = ({
  rate,
  busy,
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

  const loadExample = () => {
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
      setError("Please enter a valid positive agreed amount.");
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
    <div className="card">
      <div className="card__header">
        <div>
          <h2>Register Transport Order</h2>
          <p className="card__sub">
            Step 1: Enter the agreed shipment details. Commercial rates and company names stay off-chain in this local database.
          </p>
        </div>
        <button type="button" className="btn btn--secondary btn--sm" onClick={loadExample}>
          Load Bucharest → Belgrade Example
        </button>
      </div>

      <form onSubmit={handleSubmit} className="form-grid">
        <label className="field">
          <span>Order Reference</span>
          <input
            required
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="TO-2026-RO-RS-1001"
          />
        </label>
        <label className="field">
          <span>Forwarder (Payer)</span>
          <input
            required
            value={forwarderName}
            onChange={(e) => setForwarderName(e.target.value)}
            placeholder="Danube Freight Forwarding SRL"
          />
        </label>
        <label className="field">
          <span>Subcontracted Carrier (Payee)</span>
          <input
            required
            value={carrierName}
            onChange={(e) => setCarrierName(e.target.value)}
            placeholder="Balkan Road Express DOO"
          />
        </label>
        <label className="field">
          <span>Carrier Jurisdiction</span>
          <input
            required
            value={carrierCountry}
            onChange={(e) => setCarrierCountry(e.target.value)}
            placeholder="Serbia (Non-EU)"
          />
        </label>
        <label className="field">
          <span>Origin</span>
          <input
            required
            value={origin}
            onChange={(e) => setOrigin(e.target.value)}
            placeholder="Bucharest, RO"
          />
        </label>
        <label className="field">
          <span>Destination</span>
          <input
            required
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            placeholder="Belgrade, RS"
          />
        </label>
        <label className="field">
          <span>Agreed Freight Amount</span>
          <input
            required
            type="number"
            step="0.01"
            min="0.01"
            value={amountEur}
            onChange={(e) => setAmountEur(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Invoice Currency</span>
          <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
            <option value="EUR">EUR</option>
            <option value="USD">USD</option>
            <option value="RON">RON</option>
            <option value="RSD">RSD</option>
          </select>
        </label>

        <div className="form-grid__full form-footer">
          <div className="settlement-preview">
            Test settlement equivalent:{" "}
            <strong className="mono">{previewCkb} Test CKB</strong>{" "}
            <span className="muted">(demo scale {rate} Test CKB/EUR — NOT real euros)</span>
          </div>
          <button type="submit" className="btn btn--primary" disabled={busy}>
            Register Transport Order
          </button>
        </div>

        {error && (
          <div className="form-grid__full alert alert--error" role="alert">
            {error}
          </div>
        )}
      </form>
    </div>
  );
};
