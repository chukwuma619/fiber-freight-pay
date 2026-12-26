"use client";

import React from "react";
import type { AppConfigDTO, PaymentMode } from "@fiber-freight/shared";

interface ModeBannerProps {
  config: AppConfigDTO;
  busy: boolean;
  onSwitchMode: (mode: PaymentMode) => void;
  onTopUp: (ckb: number) => void;
  onSetLowBalance: () => void;
  onToggleTimeout: (enabled: boolean, outcome: "Success" | "Failed") => void;
  onRefresh: () => void;
}

export const ModeBanner: React.FC<ModeBannerProps> = ({
  config,
  busy,
  onSwitchMode,
  onTopUp,
  onSetLowBalance,
  onToggleTimeout,
  onRefresh,
}) => {
  const isSim = config.paymentMode === "SIMULATED";
  const rs = config.railStatus;

  const bannerTone = isSim
    ? "bg-[#fff5e3] border-[#efc982]"
    : rs.healthy
      ? "bg-[#e7f4f3] border-[#9ad1cf]"
      : "bg-[#fdeeee] border-[#e9b1b3]";

  return (
    <section
      className={`mb-4 rounded-[10px] border px-4 py-3.5 shadow-[0_1px_2px_rgba(16,28,38,0.05)] ${bannerTone}`}
      aria-label="Payment network mode"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span
            className={`inline-block rounded-full px-[9px] py-[3px] text-[11px] font-extrabold tracking-[0.06em] text-white ${
              isSim ? "bg-[#b86a00]" : "bg-[#0b6e6d]"
            }`}
          >
            {isSim ? "SIMULATED MODE (LOCAL TEST)" : "CKB TESTNET (LIVE FIBER RPC)"}
          </span>
          <p className="mt-1.5 mb-0 max-w-[720px] text-[13px]">
            {isSim
              ? "No real blockchain or Fiber payment is sent. Balances and settlements are simulated locally in Testnet CKB units — NOT real EUR."
              : "Connected directly to Fiber Network Node RPC on CKB testnet (pudge) using Testnet CKB (Fibt) — NOT real EUR. Never falls back to simulation."}
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Switch payment mode">
          <button
            type="button"
            className={`inline-flex cursor-pointer items-center justify-center rounded-[7px] border px-[11px] py-1.5 text-[12px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
              isSim
                ? "border-[#b86a00] bg-[#b86a00] text-white"
                : "border-[#c1ccd6] bg-white/70 text-[#16222c] hover:bg-white"
            }`}
            disabled={busy || isSim}
            onClick={() => onSwitchMode("SIMULATED")}
          >
            Simulated Mode
          </button>
          <button
            type="button"
            className={`inline-flex cursor-pointer items-center justify-center rounded-[7px] border px-[11px] py-1.5 text-[12px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
              !isSim
                ? "border-[#0b6e6d] bg-[#0b6e6d] text-white"
                : "border-[#c1ccd6] bg-white/70 text-[#16222c] hover:bg-white"
            }`}
            disabled={busy || !isSim}
            onClick={() => onSwitchMode("FIBER_TESTNET")}
          >
            CKB Testnet (Fiber RPC)
          </button>
          <button
            type="button"
            className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#c1ccd6] bg-white/70 px-[11px] py-1.5 text-[12px] font-semibold text-[#16222c] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-55"
            disabled={busy}
            onClick={onRefresh}
            title="Refresh node & balance status"
          >
            Refresh
          </button>
        </div>
      </div>

      {config.worker && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2.5 border-t border-black/[0.08] pt-2">
          <div className="flex flex-wrap items-baseline gap-2 text-[12px] text-[#566775]">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                config.worker.running && !config.worker.lastError
                  ? "bg-[#146c43]"
                  : "bg-[#a3262a]"
              }`}
            />
            <span className="font-semibold text-[#16222c]">Worker relay:</span>
            <span>
              {config.worker.running ? "running" : "stopped"} · ticks:{" "}
              {config.worker.tickCount} · auto-reconciled:{" "}
              {config.worker.autoReconciledCount}
            </span>
            {config.worker.lastError && (
              <span className="text-[#a3262a]">· error: {config.worker.lastError}</span>
            )}
          </div>
        </div>
      )}

      {isSim ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-black/[0.08] pt-2.5">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-semibold">Simulated Forwarder Balance:</span>
            <strong className="font-mono text-[0.9em]">
              {rs.simulatedBalanceCkb ?? "0"} Test CKB
            </strong>
            <span className="text-[#566775]">
              (demo rate: {config.eurToTestCkbRate} Test CKB = 1 EUR)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#c1ccd6] bg-white px-[9px] py-1 text-[12px] font-semibold text-[#16222c] transition-colors hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-55"
              disabled={busy}
              onClick={() => onTopUp(50)}
            >
              +50 Test CKB
            </button>
            <button
              type="button"
              className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#c1ccd6] bg-white px-[9px] py-1 text-[12px] font-semibold text-[#16222c] transition-colors hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-55"
              disabled={busy}
              onClick={onSetLowBalance}
            >
              Test Low Balance (1 Test CKB)
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] font-semibold">
              <input
                type="checkbox"
                checked={Boolean(rs.simulatedTimeoutNext)}
                disabled={busy}
                onChange={(e) =>
                  onToggleTimeout(e.target.checked, rs.simulatedTimeoutOutcome ?? "Success")
                }
                className="accent-[#0b6e6d]"
              />
              Simulate network timeout on next payment
            </label>
            {rs.simulatedTimeoutNext && (
              <select
                className="rounded-[6px] border border-[#c1ccd6] bg-white px-2 py-1 text-[12px] text-[#16222c] focus:border-[#0b6e6d] focus:outline-none"
                value={rs.simulatedTimeoutOutcome ?? "Success"}
                onChange={(e) =>
                  onToggleTimeout(true, e.target.value as "Success" | "Failed")
                }
              >
                <option value="Success">Resolves as Paid on reconcile</option>
                <option value="Failed">Resolves as Failed on reconcile</option>
              </select>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-black/[0.08] pt-2.5">
          {rs.error && (
            <div
              className="w-full rounded-[8px] border border-[#e9b1b3] bg-[#fdeeee] px-3 py-2.5 text-[13px] text-[#a3262a]"
              role="alert"
            >
              <strong>Live Fiber testnet unavailable (no fallback to simulation):</strong>{" "}
              {rs.error}
            </div>
          )}
          <div className="grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="rounded-[8px] border border-black/[0.09] bg-white/80 px-3 py-2">
              <div className="flex items-center gap-1.5 font-bold">
                Forwarder Node{" "}
                <span
                  className={`inline-block h-2 w-2 rounded-full ${
                    rs.forwarderNode?.verifiedTestnet ? "bg-[#146c43]" : "bg-[#a3262a]"
                  }`}
                />
              </div>
              <div className="font-mono text-[12px] text-[#566775]">
                {rs.forwarderNode?.rpcUrl}
              </div>
              {rs.forwarderNode?.reachable ? (
                <div className="mt-1 flex flex-wrap gap-3 text-[12px]">
                  <span>{rs.forwarderNode.version}</span>
                  <span>Ready channels: {rs.forwarderNode.readyChannelCount}</span>
                  <span>Local: {rs.forwarderNode.readyLocalBalanceCkb} Test CKB</span>
                </div>
              ) : (
                <div className="mt-1 text-[12px] text-[#566775]">
                  Offline / not reachable
                </div>
              )}
            </div>
            {rs.carrierNode && (
              <div className="rounded-[8px] border border-black/[0.09] bg-white/80 px-3 py-2">
                <div className="flex items-center gap-1.5 font-bold">
                  Carrier Node{" "}
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${
                      rs.carrierNode.verifiedTestnet ? "bg-[#146c43]" : "bg-[#a3262a]"
                    }`}
                  />
                </div>
                <div className="font-mono text-[12px] text-[#566775]">
                  {rs.carrierNode.rpcUrl}
                </div>
                {rs.carrierNode.reachable ? (
                  <div className="mt-1 flex flex-wrap gap-3 text-[12px]">
                    <span>{rs.carrierNode.version}</span>
                    <span>Ready channels: {rs.carrierNode.readyChannelCount}</span>
                    <span>Peers: {rs.carrierNode.peersCount}</span>
                  </div>
                ) : (
                  <div className="mt-1 text-[12px] text-[#566775]">
                    Offline / not reachable
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
