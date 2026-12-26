"use client";

import React from "react";
import { formatCents, type ShipmentDTO } from "@fiber-freight/shared";

interface AccountantPanelProps {
  shipments: ShipmentDTO[];
  onSelect: (id: string) => void;
}

const STATUS_BADGE_CLASSES: Record<ShipmentDTO["status"], string> = {
  REGISTERED: "bg-[#f8fafc] border-[#c1ccd6] text-[#16222c]",
  DELIVERED: "bg-[#e7f4f3] border-[#9ad1cf] text-[#085453]",
  DISPUTED: "bg-[#fdeeee] border-[#e9b1b3] text-[#a3262a]",
  PAYMENT_UNCERTAIN: "bg-[#fff5e3] border-[#efc982] text-[#9a5800]",
  PAYMENT_FAILED: "bg-[#fdeeee] border-[#e9b1b3] text-[#a3262a]",
  PAID: "bg-[#e8f5ee] border-[#a7d7be] text-[#146c43]",
};

export const AccountantPanel: React.FC<AccountantPanelProps> = ({
  shipments,
  onSelect,
}) => {
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-[10px] border border-[#d9e1e8] bg-white p-4 shadow-[0_1px_2px_rgba(16,28,38,0.05)]">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="mt-0 mb-1 text-[18px] font-bold">
              Accountant Reconciliation Ledger
            </h2>
            <p className="m-0 text-[13px] text-[#566775]">
              Links each transport order, carrier invoice, CMR/POD proof, approval, and settlement status for authorized accountants and auditors.
            </p>
          </div>
          <a
            className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#0b6e6d] bg-[#0b6e6d] px-[11px] py-1.5 text-[12px] font-semibold text-white no-underline transition-colors hover:bg-[#085453]"
            href="/api/accountant/export.csv"
          >
            Download Full Accountant CSV
          </a>
        </div>

        {shipments.length === 0 ? (
          <p className="m-0 text-[#566775]">No shipments recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[12px]">
              <thead>
                <tr>
                  <th className="border-b border-[#d9e1e8] bg-[#f8fafc] px-2.5 py-[9px] text-left font-bold text-[#566775]">
                    Order Ref
                  </th>
                  <th className="border-b border-[#d9e1e8] bg-[#f8fafc] px-2.5 py-[9px] text-left font-bold text-[#566775]">
                    Route / Carrier
                  </th>
                  <th className="border-b border-[#d9e1e8] bg-[#f8fafc] px-2.5 py-[9px] text-left font-bold text-[#566775]">
                    Commercial
                  </th>
                  <th className="border-b border-[#d9e1e8] bg-[#f8fafc] px-2.5 py-[9px] text-left font-bold text-[#566775]">
                    CMR / POD
                  </th>
                  <th className="border-b border-[#d9e1e8] bg-[#f8fafc] px-2.5 py-[9px] text-left font-bold text-[#566775]">
                    Invoice
                  </th>
                  <th className="border-b border-[#d9e1e8] bg-[#f8fafc] px-2.5 py-[9px] text-left font-bold text-[#566775]">
                    Mode / Asset
                  </th>
                  <th className="border-b border-[#d9e1e8] bg-[#f8fafc] px-2.5 py-[9px] text-left font-bold text-[#566775]">
                    Payment Status
                  </th>
                  <th className="border-b border-[#d9e1e8] bg-[#f8fafc] px-2.5 py-[9px] text-left font-bold text-[#566775]">
                    Payment Hash
                  </th>
                </tr>
              </thead>
              <tbody>
                {shipments.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => onSelect(s.id)}
                    className="group cursor-pointer"
                  >
                    <td className="border-b border-[#d9e1e8] px-2.5 py-[9px] align-top font-mono text-[0.9em] group-hover:bg-[#e7f4f3]">
                      {s.reference}
                    </td>
                    <td className="border-b border-[#d9e1e8] px-2.5 py-[9px] align-top group-hover:bg-[#e7f4f3]">
                      {s.origin} → {s.destination}
                      <div className="text-[12px] text-[#566775]">{s.carrierName}</div>
                    </td>
                    <td className="border-b border-[#d9e1e8] px-2.5 py-[9px] align-top font-mono text-[0.9em] group-hover:bg-[#e7f4f3]">
                      {formatCents(s.agreedAmountCents, s.currency)}
                    </td>
                    <td className="border-b border-[#d9e1e8] px-2.5 py-[9px] align-top group-hover:bg-[#e7f4f3]">
                      {s.deliveryProof ? s.deliveryProof.cmrNumber : "Missing"}
                    </td>
                    <td className="border-b border-[#d9e1e8] px-2.5 py-[9px] align-top group-hover:bg-[#e7f4f3]">
                      {s.invoice
                        ? `${s.invoice.invoiceNumber} (${s.invoice.matchStatus}${s.invoice.approved ? ", Approved" : ""})`
                        : "Missing"}
                    </td>
                    <td className="border-b border-[#d9e1e8] px-2.5 py-[9px] align-top group-hover:bg-[#e7f4f3]">
                      {s.latestPayment
                        ? `${s.latestPayment.mode} · ${s.latestPayment.settlementAmountCkb} Test CKB`
                        : `${s.settlementAmountCkb} Test CKB (est.)`}
                    </td>
                    <td className="border-b border-[#d9e1e8] px-2.5 py-[9px] align-top group-hover:bg-[#e7f4f3]">
                      <span
                        className={`inline-block rounded-full border px-2.5 py-[3px] text-[11px] font-bold ${STATUS_BADGE_CLASSES[s.status]}`}
                      >
                        {s.latestPayment?.status ?? "UNPAID"}
                      </span>
                    </td>
                    <td className="border-b border-[#d9e1e8] px-2.5 py-[9px] align-top font-mono text-[12px] text-[#566775] group-hover:bg-[#e7f4f3]">
                      {s.latestPayment?.fiberPaymentHash
                        ? `${s.latestPayment.fiberPaymentHash.slice(0, 14)}…`
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rounded-[10px] border border-[#c1ccd6] bg-[#f8fafc] p-4 shadow-[0_1px_2px_rgba(16,28,38,0.05)]">
        <h3 className="mt-0 mb-1 text-[15px] font-bold">
          Prototype Scope &amp; Honest Limitations (v1)
        </h3>
        <ul className="mt-2 mb-0 flex list-disc flex-col gap-1.5 pl-[18px]">
          <li>
            <strong>No live USDC or USDT on CKB:</strong> As of December 2026, Force Bridge has
            sunset and USDI was discontinued in June 2026. This prototype uses{" "}
            <strong>Testnet CKB</strong> (real Fiber testnet{" "}
            <code className="font-mono text-[0.9em]">Fibt</code> or local simulation) and is{" "}
            <strong>not real euros</strong>.
          </li>
          <li>
            <strong>Privacy boundary:</strong> Commercial rates, company names, routes,
            invoice numbers, and CMR documents stay off-chain in the local SQLite database and
            are never placed into Fiber invoice descriptions. Fiber payments route off-chain,
            but <em>opening and closing payment channels is visible on-chain</em>.
          </li>
          <li>
            <strong>Not post-quantum private:</strong> Do not treat this prototype as a
            post-quantum private payment system.
          </li>
          <li>
            <strong>Deferred to later phases:</strong> Real EUR/USD settlement (requires a live
            stablecoin and licensed payment/FX providers), VAT/e-invoicing compliance workflows,
            and integrations with Romanian accounting tools (SAGA, SmartBill Conta, WinMENTOR,
            NextUp, ContApp) or TMS/ERP platforms.
          </li>
        </ul>
      </div>
    </div>
  );
};
