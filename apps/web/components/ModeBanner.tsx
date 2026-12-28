"use client";

import React from "react";
import type { AppConfigDTO } from "@fiber-freight/shared";
import { BTN_SECONDARY } from "../lib/ui";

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

  return (
    <section
      className="border-b border-slate-200 bg-white"
      aria-label="Fiber Testnet network details"
    >
      <div className="mx-auto max-w-6xl px-6 py-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="m-0 text-[14px] font-semibold text-slate-900">
              Fiber Testnet (pudge)
            </h2>
            <p className="m-0 mt-0.5 text-[13px] text-slate-500">
              Uses Testnet CKB (Fibt) — not real EUR. Demo scale:{" "}
              {config.eurToTestCkbRate} Test CKB = 1 EUR.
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

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-slate-900">
                Forwarder node
              </span>
              <span className="inline-flex items-center gap-1.5 text-[12px] text-slate-600">
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full ${
                    rs.forwarderNode?.verifiedTestnet
                      ? "bg-emerald-500"
                      : "bg-rose-500"
                  }`}
                />
                {rs.forwarderNode?.reachable ? `v${rs.forwarderNode.version}` : "Offline"}
              </span>
            </div>
            <div className="mt-1 font-mono text-[12px] text-slate-500">
              {rs.forwarderNode?.rpcUrl}
            </div>
            {rs.forwarderNode?.reachable && (
              <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-200/80 pt-3 text-[12px]">
                <div>
                  <dt className="text-slate-500">Balance</dt>
                  <dd className="m-0 font-mono font-medium tabular-nums text-slate-900">
                    {rs.forwarderNode.readyLocalBalanceCkb} CKB
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Channels</dt>
                  <dd className="m-0 font-medium tabular-nums text-slate-900">
                    {rs.forwarderNode.readyChannelCount} ready
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Peers</dt>
                  <dd className="m-0 font-medium tabular-nums text-slate-900">
                    {rs.forwarderNode.peersCount}
                  </dd>
                </div>
              </dl>
            )}
          </div>

          {rs.carrierNode && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-slate-900">
                  Carrier node
                </span>
                <span className="inline-flex items-center gap-1.5 text-[12px] text-slate-600">
                  <span
                    className={`inline-block h-1.5 w-1.5 rounded-full ${
                      rs.carrierNode.verifiedTestnet
                        ? "bg-emerald-500"
                        : "bg-rose-500"
                    }`}
                  />
                  {rs.carrierNode.reachable ? `v${rs.carrierNode.version}` : "Offline"}
                </span>
              </div>
              <div className="mt-1 font-mono text-[12px] text-slate-500">
                {rs.carrierNode.rpcUrl}
              </div>
              {rs.carrierNode.reachable && (
                <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-200/80 pt-3 text-[12px]">
                  <div>
                    <dt className="text-slate-500">Balance</dt>
                    <dd className="m-0 font-mono font-medium tabular-nums text-slate-900">
                      {rs.carrierNode.readyLocalBalanceCkb} CKB
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Channels</dt>
                    <dd className="m-0 font-medium tabular-nums text-slate-900">
                      {rs.carrierNode.readyChannelCount} ready
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Peers</dt>
                    <dd className="m-0 font-medium tabular-nums text-slate-900">
                      {rs.carrierNode.peersCount}
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          )}
        </div>

        {config.worker && (
          <div className="mt-3 text-[12px] text-slate-500 tabular-nums">
            Relay worker: {config.worker.running ? "running" : "stopped"} ·{" "}
            {config.worker.tickCount} ticks · {config.worker.autoReconciledCount}{" "}
            auto-reconciled
            {config.worker.lastError && (
              <span className="text-rose-600"> · {config.worker.lastError}</span>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
