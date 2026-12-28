"use client";

import React, { useState } from "react";
import type { AppConfigDTO } from "@fiber-freight/shared";
import { BTN_GHOST, BTN_SECONDARY } from "../lib/ui";

interface NetworkDetailsPanelProps {
  config: AppConfigDTO;
  busy: boolean;
  onRefresh: () => void;
  onClose: () => void;
}

export const ModeBanner: React.FC<NetworkDetailsPanelProps> = ({
  config,
  busy,
  onRefresh,
  onClose,
}) => {
  const rs = config.railStatus;
  const carrier = rs.carrierNode ?? null;
  const [copiedPubkey, setCopiedPubkey] = useState(false);

  const handleCopyPubkey = async () => {
    if (!carrier?.pubkey || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(carrier.pubkey);
      setCopiedPubkey(true);
      window.setTimeout(() => setCopiedPubkey(false), 1500);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  return (
    <section
      className="border-b border-slate-200 bg-white"
      aria-label="Carrier Fiber node details"
    >
      <div className="mx-auto max-w-6xl px-6 py-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="m-0 text-[14px] font-semibold text-slate-900">
              {config.paymentMode === "SIMULATED"
                ? "Simulated Mode"
                : "Fiber Testnet (pudge) — Carrier Node"}
            </h2>
            <p className="m-0 mt-0.5 text-[13px] text-slate-500">
              {config.paymentMode === "SIMULATED"
                ? `No live carrier Fiber RPC required in simulated mode. Demo scale: ${config.eurToTestCkbRate} Test CKB = 1 EUR.`
                : `Receiver-only carrier node issuing zero-metadata Fibt invoices for Fiber Studio. Demo scale: ${config.eurToTestCkbRate} Test CKB = 1 EUR.`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={BTN_SECONDARY}
              disabled={busy}
              onClick={onRefresh}
            >
              Refresh
            </button>
            <button
              type="button"
              className={BTN_SECONDARY}
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </div>

        {rs.error && (
          <div
            className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] text-rose-700"
            role="alert"
          >
            {rs.error}
          </div>
        )}

        {config.paymentMode === "SIMULATED" ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 text-[13px] text-slate-600">
            Invoices and QR codes are generated locally (prefixed{" "}
            <code className="font-mono text-[12px] text-slate-800">
              fibt_sim_
            </code>
            ) so you can preview the full Fiber Studio scan-and-pay workflow
            without running a live Fiber node.
          </div>
        ) : (
          carrier && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-slate-900">
                  Carrier node (receiver)
                </span>
                <span className="inline-flex items-center gap-1.5 text-[12px] text-slate-600">
                  <span
                    className={`inline-block h-1.5 w-1.5 rounded-full ${
                      carrier.verifiedTestnet ? "bg-emerald-500" : "bg-rose-500"
                    }`}
                  />
                  {carrier.reachable ? `v${carrier.version}` : "Offline"}
                </span>
              </div>
              <div className="mt-1 font-mono text-[12px] text-slate-500">
                {carrier.rpcUrl}
              </div>

              {carrier.jitLspPubkey && (
                <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-700">
                  <span
                    className={`inline-block h-1.5 w-1.5 rounded-full ${
                      carrier.jitLspConnected
                        ? "bg-emerald-500"
                        : "animate-pulse bg-amber-500"
                    }`}
                  />
                  Studio LSP (JIT):{" "}
                  {carrier.jitLspConnected ? "Connected" : "Connecting…"}
                </div>
              )}

              {carrier.pubkey && (
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2">
                  <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                    Node pubkey
                  </span>
                  <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-slate-700">
                    {carrier.pubkey}
                  </code>
                  <button
                    type="button"
                    className={BTN_GHOST}
                    onClick={() => void handleCopyPubkey()}
                  >
                    {copiedPubkey ? "Copied" : "Copy"}
                  </button>
                </div>
              )}

              {carrier.reachable && (
                <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-200/80 pt-3 text-[12px] sm:grid-cols-4">
                  <div>
                    <dt className="text-slate-500">Received</dt>
                    <dd className="m-0 font-mono font-medium tabular-nums text-slate-900">
                      {carrier.readyLocalBalanceCkb} CKB
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Inbound capacity</dt>
                    <dd className="m-0 font-mono font-medium tabular-nums text-slate-900">
                      {carrier.readyRemoteBalanceCkb} CKB
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Channels</dt>
                    <dd className="m-0 font-medium tabular-nums text-slate-900">
                      {carrier.readyChannelCount} ready
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Peers</dt>
                    <dd className="m-0 font-medium tabular-nums text-slate-900">
                      {carrier.peersCount}
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          )
        )}

        {config.worker && (
          <div className="mt-3 text-[12px] text-slate-500 tabular-nums">
            Invoice poller: {config.worker.running ? "running" : "stopped"} ·{" "}
            {config.worker.tickCount} ticks · {config.worker.autoReconciledCount}{" "}
            auto-settled
            {config.worker.lastError && (
              <span className="text-rose-600"> · {config.worker.lastError}</span>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
