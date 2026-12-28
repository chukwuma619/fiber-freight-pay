"use client";

import React from "react";
import {
  formatCents,
  formatShannonsAsCkb,
  type ShipmentDTO,
} from "@fiber-freight/shared";
import {
  BTN_PRIMARY,
  CARD_CLASS,
  STATUS_BADGE_CLASSES,
  STATUS_LABELS,
} from "../lib/ui";

interface AccountantPanelProps {
  shipments: ShipmentDTO[];
  onSelect: (id: string) => void;
}

export const AccountantPanel: React.FC<AccountantPanelProps> = ({
  shipments,
  onSelect,
}) => {
  const paidShipments = shipments.filter((s) => s.status === "PAID");
  const totalCommercialCents = shipments.reduce(
    (sum, s) => sum + s.agreedAmountCents,
    0,
  );
  const settledShannons = paidShipments.reduce((sum, s) => {
    const raw =
      s.latestPayment?.settlementAmountShannons ?? s.settlementAmountShannons;
    return sum + BigInt(raw);
  }, 0n);

  const primaryCurrency = shipments[0]?.currency ?? "EUR";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="m-0 text-[20px] font-semibold tracking-[-0.02em] text-slate-900">
            Accountant ledger
          </h1>
          <p className="m-0 mt-1 text-[13px] text-slate-500">
            Reconciles orders, CMR proofs, invoices, and off-chain Fiber settlements.
          </p>
        </div>
        <a className={BTN_PRIMARY} href="/api/accountant/export.csv">
          Export CSV
        </a>
      </div>

      {/* Unified KPI strip */}
      <div
        className={`${CARD_CLASS} grid grid-cols-2 divide-y divide-slate-100 sm:grid-cols-4 sm:divide-x sm:divide-y-0`}
      >
        <div className="px-5 py-4">
          <div className="text-[12px] text-slate-500">Orders</div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums text-slate-900">
            {shipments.length}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-[12px] text-slate-500">Paid</div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums text-emerald-700">
            {paidShipments.length}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-[12px] text-slate-500">Commercial value</div>
          <div className="mt-1 font-mono text-[19px] font-semibold tabular-nums text-slate-900">
            {formatCents(totalCommercialCents, primaryCurrency)}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-[12px] text-slate-500">Settled Test CKB</div>
          <div className="mt-1 font-mono text-[19px] font-semibold tabular-nums text-slate-900">
            {formatShannonsAsCkb(settledShannons.toString())}
          </div>
        </div>
      </div>

      {/* Clean Ledger Table */}
      <div className={`${CARD_CLASS} overflow-hidden`}>
        {shipments.length === 0 ? (
          <p className="m-0 px-6 py-12 text-center text-[13px] text-slate-400">
            No orders recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[12px] font-medium text-slate-500">
                  <th className="px-5 py-3 text-left font-medium">Reference</th>
                  <th className="px-5 py-3 text-left font-medium">Route</th>
                  <th className="px-5 py-3 text-left font-medium">CMR</th>
                  <th className="px-5 py-3 text-left font-medium">Invoice</th>
                  <th className="px-5 py-3 text-right font-medium">Amount</th>
                  <th className="px-5 py-3 text-right font-medium">Test CKB</th>
                  <th className="px-5 py-3 text-left font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shipments.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => onSelect(s.id)}
                    className="cursor-pointer transition-colors hover:bg-slate-50"
                  >
                    <td className="px-5 py-3.5 font-mono text-[12px] font-medium text-slate-900">
                      {s.reference}
                    </td>
                    <td className="px-5 py-3.5 text-slate-900">
                      {s.origin.split(",")[0]} → {s.destination.split(",")[0]}
                      <div className="text-[12px] text-slate-500">
                        {s.carrierName}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 font-mono text-[12px] text-slate-600">
                      {s.deliveryProof ? s.deliveryProof.cmrNumber : "—"}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-[12px] text-slate-600">
                      {s.invoice ? s.invoice.invoiceNumber : "—"}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-900">
                      {formatCents(s.agreedAmountCents, s.currency)}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-600">
                      {s.latestPayment?.settlementAmountCkb ?? s.settlementAmountCkb}
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ${STATUS_BADGE_CLASSES[s.status]}`}
                      >
                        {STATUS_LABELS[s.status]}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Collapsible Honest Limitations */}
      <div className={`${CARD_CLASS} px-6 py-3.5`}>
        <details className="disclosure w-full">
          <summary className="text-[13px] font-medium text-slate-500 hover:text-slate-900">
            Prototype scope &amp; limitations (v1)
          </summary>
          <ul className="mt-3 mb-1 list-disc space-y-2 border-t border-slate-100 pt-3 pl-5 text-[13px] text-slate-600">
            <li>
              <strong className="font-medium text-slate-800">
                No live USDC or USDT on CKB:
              </strong>{" "}
              As of December 2026, Force Bridge has sunset and USDI was
              discontinued in June 2026. This prototype uses Testnet CKB (real
              Fiber testnet <code className="font-mono text-[12px]">Fibt</code>{" "}
              on CKB pudge testnet) and is not real euros.
            </li>
            <li>
              <strong className="font-medium text-slate-800">
                Privacy boundary:
              </strong>{" "}
              Commercial rates, company names, routes, invoice numbers, and CMR
              documents stay off-chain in local SQLite and are never placed into
              Fiber invoice descriptions. Payments route off-chain, but opening
              and closing payment channels is visible on-chain.
            </li>
            <li>
              <strong className="font-medium text-slate-800">
                Not post-quantum private:
              </strong>{" "}
              Do not treat this prototype as a post-quantum private payment
              system.
            </li>
            <li>
              <strong className="font-medium text-slate-800">
                Deferred integrations:
              </strong>{" "}
              Real EUR/USD settlement, VAT/e-invoicing compliance, and Romanian
              accounting tool integrations (SAGA, SmartBill Conta, WinMENTOR,
              NextUp, ContApp) are out of scope for v1.
            </li>
          </ul>
        </details>
      </div>
    </div>
  );
};
