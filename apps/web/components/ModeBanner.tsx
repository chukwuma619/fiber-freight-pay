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

  return (
    <section
      className={`mode-banner ${isSim ? "mode-banner--sim" : rs.healthy ? "mode-banner--testnet" : "mode-banner--error"}`}
      aria-label="Payment network mode"
    >
      <div className="mode-banner__top">
        <div className="mode-banner__identity">
          <span className={`mode-pill ${isSim ? "mode-pill--sim" : "mode-pill--testnet"}`}>
            {isSim ? "SIMULATED MODE (LOCAL TEST)" : "CKB TESTNET (LIVE FIBER RPC)"}
          </span>
          <p className="mode-banner__desc">
            {isSim
              ? "No real blockchain or Fiber payment is sent. Balances and settlements are simulated locally in Testnet CKB units — NOT real EUR."
              : "Connected directly to Fiber Network Node RPC on CKB testnet (pudge) using Testnet CKB (Fibt) — NOT real EUR. Never falls back to simulation."}
          </p>
        </div>

        <div className="mode-switch" role="group" aria-label="Switch payment mode">
          <button
            type="button"
            className={`btn btn--sm ${isSim ? "btn--active" : "btn--ghost"}`}
            disabled={busy || isSim}
            onClick={() => onSwitchMode("SIMULATED")}
          >
            Simulated Mode
          </button>
          <button
            type="button"
            className={`btn btn--sm ${!isSim ? "btn--active-teal" : "btn--ghost"}`}
            disabled={busy || !isSim}
            onClick={() => onSwitchMode("FIBER_TESTNET")}
          >
            CKB Testnet (Fiber RPC)
          </button>
          <button
            type="button"
            className="btn btn--sm btn--ghost"
            disabled={busy}
            onClick={onRefresh}
            title="Refresh node & balance status"
          >
            Refresh
          </button>
        </div>
      </div>

      {config.worker && (
        <div className="mode-banner__controls" style={{ paddingTop: 8, marginTop: 8 }}>
          <div className="stat-inline muted-xs">
            <span className={`dot ${config.worker.running && !config.worker.lastError ? "dot--ok" : "dot--bad"}`} />
            <span className="stat-inline__label">Worker relay:</span>
            <span>
              {config.worker.running ? "running" : "stopped"} · ticks: {config.worker.tickCount} · auto-reconciled: {config.worker.autoReconciledCount}
            </span>
            {config.worker.lastError && (
              <span style={{ color: "var(--red)" }}>· error: {config.worker.lastError}</span>
            )}
          </div>
        </div>
      )}

      {isSim ? (
        <div className="mode-banner__controls">
          <div className="stat-inline">
            <span className="stat-inline__label">Simulated Forwarder Balance:</span>
            <strong className="mono">{rs.simulatedBalanceCkb ?? "0"} Test CKB</strong>
            <span className="muted">(demo rate: {config.eurToTestCkbRate} Test CKB = 1 EUR)</span>
          </div>
          <div className="control-row">
            <button
              type="button"
              className="btn btn--xs"
              disabled={busy}
              onClick={() => onTopUp(50)}
            >
              +50 Test CKB
            </button>
            <button
              type="button"
              className="btn btn--xs"
              disabled={busy}
              onClick={onSetLowBalance}
            >
              Test Low Balance (1 Test CKB)
            </button>
            <label className="checkbox-inline">
              <input
                type="checkbox"
                checked={Boolean(rs.simulatedTimeoutNext)}
                disabled={busy}
                onChange={(e) =>
                  onToggleTimeout(e.target.checked, rs.simulatedTimeoutOutcome ?? "Success")
                }
              />
              Simulate network timeout on next payment
            </label>
            {rs.simulatedTimeoutNext && (
              <select
                className="select-xs"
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
        <div className="mode-banner__controls">
          {rs.error && (
            <div className="alert alert--error" role="alert">
              <strong>Live Fiber testnet unavailable (no fallback to simulation):</strong>{" "}
              {rs.error}
            </div>
          )}
          <div className="node-grid">
            <div className="node-card">
              <div className="node-card__title">
                Forwarder Node{" "}
                <span className={rs.forwarderNode?.verifiedTestnet ? "dot dot--ok" : "dot dot--bad"} />
              </div>
              <div className="node-card__meta mono">{rs.forwarderNode?.rpcUrl}</div>
              {rs.forwarderNode?.reachable ? (
                <div className="node-card__stats">
                  <span>{rs.forwarderNode.version}</span>
                  <span>Ready channels: {rs.forwarderNode.readyChannelCount}</span>
                  <span>Local: {rs.forwarderNode.readyLocalBalanceCkb} Test CKB</span>
                </div>
              ) : (
                <div className="node-card__stats muted">Offline / not reachable</div>
              )}
            </div>
            {rs.carrierNode && (
              <div className="node-card">
                <div className="node-card__title">
                  Carrier Node{" "}
                  <span className={rs.carrierNode.verifiedTestnet ? "dot dot--ok" : "dot dot--bad"} />
                </div>
                <div className="node-card__meta mono">{rs.carrierNode.rpcUrl}</div>
                {rs.carrierNode.reachable ? (
                  <div className="node-card__stats">
                    <span>{rs.carrierNode.version}</span>
                    <span>Ready channels: {rs.carrierNode.readyChannelCount}</span>
                    <span>Peers: {rs.carrierNode.peersCount}</span>
                  </div>
                ) : (
                  <div className="node-card__stats muted">Offline / not reachable</div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
