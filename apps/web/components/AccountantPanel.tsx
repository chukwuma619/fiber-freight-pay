"use client";

import React from "react";
import { formatCents, type ShipmentDTO } from "@fiber-freight/shared";

interface AccountantPanelProps {
  shipments: ShipmentDTO[];
  onSelect: (id: string) => void;
}

export const AccountantPanel: React.FC<AccountantPanelProps> = ({
  shipments,
  onSelect,
}) => {
  return (
    <div className="stack-lg">
      <div className="card">
        <div className="card__header">
          <div>
            <h2>Accountant Reconciliation Ledger</h2>
            <p className="card__sub">
              Links each transport order, carrier invoice, CMR/POD proof, approval, and settlement status for authorized accountants and auditors.
            </p>
          </div>
          <a className="btn btn--primary btn--sm" href="/api/accountant/export.csv">
            Download Full Accountant CSV
          </a>
        </div>

        {shipments.length === 0 ? (
          <p className="muted">No shipments recorded yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="ledger-table">
              <thead>
                <tr>
                  <th>Order Ref</th>
                  <th>Route / Carrier</th>
                  <th>Commercial</th>
                  <th>CMR / POD</th>
                  <th>Invoice</th>
                  <th>Mode / Asset</th>
                  <th>Payment Status</th>
                  <th>Payment Hash</th>
                </tr>
              </thead>
              <tbody>
                {shipments.map((s) => (
                  <tr key={s.id} onClick={() => onSelect(s.id)} className="clickable-row">
                    <td className="mono">{s.reference}</td>
                    <td>
                      {s.origin} → {s.destination}
                      <div className="muted-xs">{s.carrierName}</div>
                    </td>
                    <td className="mono">{formatCents(s.agreedAmountCents, s.currency)}</td>
                    <td>{s.deliveryProof ? s.deliveryProof.cmrNumber : "Missing"}</td>
                    <td>
                      {s.invoice
                        ? `${s.invoice.invoiceNumber} (${s.invoice.matchStatus}${s.invoice.approved ? ", Approved" : ""})`
                        : "Missing"}
                    </td>
                    <td>
                      {s.latestPayment
                        ? `${s.latestPayment.mode} · ${s.latestPayment.settlementAmountCkb} Test CKB`
                        : `${s.settlementAmountCkb} Test CKB (est.)`}
                    </td>
                    <td>
                      <span className={`badge badge--${s.status.toLowerCase()}`}>
                        {s.latestPayment?.status ?? "UNPAID"}
                      </span>
                    </td>
                    <td className="mono muted-xs">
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

      <div className="card limitations-card">
        <h3>Prototype Scope &amp; Honest Limitations (v1)</h3>
        <ul>
          <li>
            <strong>No live USDC or USDT on CKB:</strong> As of December 2026, Force Bridge has
            sunset and USDI was discontinued in June 2026. This prototype uses{" "}
            <strong>Testnet CKB</strong> (real Fiber testnet <code>Fibt</code> or local
            simulation) and is <strong>not real euros</strong>.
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
