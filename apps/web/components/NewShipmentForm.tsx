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

const INPUT_CLASS =
  "rounded-[6px] border border-[#c1ccd6] bg-white px-2.5 py-2 text-[13px] text-[#16222c] focus:border-[#0b6e6d] focus:outline-none focus:ring-2 focus:ring-[#0b6e6d]/20 disabled:bg-[#f8fafc] disabled:text-[#566775]";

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
    <div className="rounded-[10px] border border-[#d9e1e8] bg-white p-4 shadow-[0_1px_2px_rgba(16,28,38,0.05)]">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="mt-0 mb-1 text-[18px] font-bold">
            Register Transport Order
          </h2>
          <p className="m-0 text-[13px] text-[#566775]">
            Step 1: Enter the agreed shipment details. Commercial rates and company names stay off-chain in this local database.
          </p>
        </div>
        <button
          type="button"
          className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#c1ccd6] bg-[#f8fafc] px-[11px] py-1.5 text-[12px] font-semibold text-[#16222c] transition-colors hover:bg-[#eef2f6]"
          onClick={loadExample}
        >
          Load Bucharest → Belgrade Example
        </button>
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-[#566775]">
            Order Reference
          </span>
          <input
            required
            className={INPUT_CLASS}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="TO-2026-RO-RS-1001"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-[#566775]">
            Forwarder (Payer)
          </span>
          <input
            required
            className={INPUT_CLASS}
            value={forwarderName}
            onChange={(e) => setForwarderName(e.target.value)}
            placeholder="Danube Freight Forwarding SRL"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-[#566775]">
            Subcontracted Carrier (Payee)
          </span>
          <input
            required
            className={INPUT_CLASS}
            value={carrierName}
            onChange={(e) => setCarrierName(e.target.value)}
            placeholder="Balkan Road Express DOO"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-[#566775]">
            Carrier Jurisdiction
          </span>
          <input
            required
            className={INPUT_CLASS}
            value={carrierCountry}
            onChange={(e) => setCarrierCountry(e.target.value)}
            placeholder="Serbia (Non-EU)"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-[#566775]">Origin</span>
          <input
            required
            className={INPUT_CLASS}
            value={origin}
            onChange={(e) => setOrigin(e.target.value)}
            placeholder="Bucharest, RO"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-[#566775]">
            Destination
          </span>
          <input
            required
            className={INPUT_CLASS}
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            placeholder="Belgrade, RS"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-[#566775]">
            Agreed Freight Amount
          </span>
          <input
            required
            type="number"
            step="0.01"
            min="0.01"
            className={INPUT_CLASS}
            value={amountEur}
            onChange={(e) => setAmountEur(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-[#566775]">
            Invoice Currency
          </span>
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

        <div className="col-span-full flex flex-wrap items-center justify-between gap-3 border-t border-[#d9e1e8] pt-2">
          <div>
            Test settlement equivalent:{" "}
            <strong className="font-mono text-[0.9em]">{previewCkb} Test CKB</strong>{" "}
            <span className="text-[#566775]">
              (demo scale {rate} Test CKB/EUR — NOT real euros)
            </span>
          </div>
          <button
            type="submit"
            className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#0b6e6d] bg-[#0b6e6d] px-3.5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[#085453] disabled:cursor-not-allowed disabled:opacity-55"
            disabled={busy}
          >
            Register Transport Order
          </button>
        </div>

        {error && (
          <div
            className="col-span-full rounded-[8px] border border-[#e9b1b3] bg-[#fdeeee] px-3 py-2.5 text-[13px] text-[#a3262a]"
            role="alert"
          >
            {error}
          </div>
        )}
      </form>
    </div>
  );
};
