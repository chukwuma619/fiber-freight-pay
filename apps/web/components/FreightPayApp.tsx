"use client";

import React, { useCallback, useEffect, useState } from "react";
import type {
  AppConfigDTO,
  CreateShipmentInput,
  PaymentAttemptResult,
  RecordPodInput,
  RegisterInvoiceInput,
  ShipmentDTO,
} from "@fiber-freight/shared";
import { formatCents } from "@fiber-freight/shared";
import * as api from "../lib/api";
import {
  CARD_CLASS,
  STATUS_DOT_CLASSES,
  STATUS_LABELS,
} from "../lib/ui";
import { AccountantPanel } from "./AccountantPanel";
import { ModeBanner } from "./ModeBanner";
import { NewShipmentForm } from "./NewShipmentForm";
import { ShipmentDetail } from "./ShipmentDetail";

export const FreightPayApp: React.FC = () => {
  const [config, setConfig] = useState<AppConfigDTO | null>(null);
  const [shipments, setShipments] = useState<ShipmentDTO[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<"orders" | "ledger">("orders");
  const [showNetwork, setShowNetwork] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<PaymentAttemptResult | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [cfg, list] = await Promise.all([
        api.fetchConfig(),
        api.fetchShipments(),
      ]);
      setConfig(cfg);
      setShipments(list);
      setSelectedId((prev) => {
        if (prev && list.some((s) => s.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
      setBannerError(null);
      if (cfg.railStatus.error) {
        setShowNetwork(true);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selected = shipments.find((s) => s.id === selectedId) ?? null;

  const upsertShipment = (updated: ShipmentDTO) => {
    setShipments((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      if (exists) return prev.map((s) => (s.id === updated.id ? updated : s));
      return [updated, ...prev];
    });
  };

  const withBusy = async (fn: () => Promise<void>) => {
    setBusy(true);
    setBannerError(null);
    try {
      await fn();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const startNewOrder = () => {
    setTab("orders");
    setSelectedId(null);
    setFeedback(null);
  };

  const handleCreateShipment = async (input: CreateShipmentInput) => {
    setBusy(true);
    setFeedback(null);
    try {
      const created = await api.createShipment(input);
      upsertShipment(created);
      setSelectedId(created.id);
      setTab("orders");
    } finally {
      setBusy(false);
    }
  };

  const handleRecordPod = async (input: RecordPodInput) => {
    if (!selected) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.recordPod(selected.id, input);
      upsertShipment(res.shipment);
      if (res.paymentAttempt) setFeedback(res.paymentAttempt);
      setConfig(await api.fetchConfig());
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterInvoice = async (input: RegisterInvoiceInput) => {
    if (!selected) return;
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await api.registerInvoice(selected.id, input);
      upsertShipment(updated);
    } finally {
      setBusy(false);
    }
  };

  const handleApproveInvoice = async () => {
    if (!selected) return;
    await withBusy(async () => {
      const res = await api.approveInvoice(selected.id);
      upsertShipment(res.shipment);
      if (res.paymentAttempt) setFeedback(res.paymentAttempt);
      setConfig(await api.fetchConfig());
    });
  };

  const handleRaiseDispute = async (reason: string) => {
    if (!selected) return;
    await withBusy(async () => {
      upsertShipment(await api.raiseDispute(selected.id, reason));
      setFeedback(null);
    });
  };

  const handleResolveDispute = async (note: string) => {
    if (!selected) return;
    await withBusy(async () => {
      upsertShipment(await api.resolveDispute(selected.id, note));
      setFeedback(null);
    });
  };

  const handleTriggerPayment = async () => {
    if (!selected) return;
    await withBusy(async () => {
      const res = await api.triggerPayment(selected.id);
      if (res.shipment) upsertShipment(res.shipment);
      setFeedback(res);
      setConfig(await api.fetchConfig());
    });
  };

  const handleReconcile = async () => {
    if (!selected) return;
    await withBusy(async () => {
      const res = await api.reconcilePayment(
        selected.id,
        selected.latestPayment?.id,
      );
      if (res.shipment) upsertShipment(res.shipment);
      setFeedback(res);
      setConfig(await api.fetchConfig());
    });
  };

  const handleCancelInvoice = async () => {
    if (!selected) return;
    await withBusy(async () => {
      const res = await api.cancelInvoice(
        selected.id,
        selected.latestPayment?.id,
      );
      if (res.shipment) upsertShipment(res.shipment);
      setFeedback(res);
      setConfig(await api.fetchConfig());
    });
  };

  const handleSimulatePayInvoice = async () => {
    if (!selected) return;
    await withBusy(async () => {
      const res = await api.simulatePayInvoice(selected.id);
      if (res.shipment) upsertShipment(res.shipment);
      setFeedback(res);
      setConfig(await api.fetchConfig());
    });
  };

  // Silently poll carrier node every 3s while the selected order is awaiting payment
  useEffect(() => {
    if (!selected || selected.status !== "AWAITING_PAYMENT") return;
    const shipmentId = selected.id;
    const paymentId = selected.latestPayment?.id;
    let cancelled = false;
    let inFlight = false;

    const timer = window.setInterval(() => {
      if (cancelled || inFlight) return;
      inFlight = true;
      void (async () => {
        try {
          const res = await api.reconcilePayment(
            shipmentId,
            paymentId,
            "ui-poller",
          );
          if (cancelled || !res.shipment) return;
          if (res.shipment.status !== "AWAITING_PAYMENT") {
            upsertShipment(res.shipment);
            setFeedback(res);
            try {
              const cfg = await api.fetchConfig();
              if (!cancelled) setConfig(cfg);
            } catch {
              // Ignore transient config refresh failures
            }
          }
        } catch {
          // Keep polling silently on transient network hiccups
        } finally {
          inFlight = false;
        }
      })();
    }, 3000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selected?.id, selected?.status, selected?.latestPayment?.id]);

  const healthy = config?.railStatus.healthy ?? false;
  const isSimulated = config?.paymentMode === "SIMULATED";
  const carrierBal =
    config?.railStatus.carrierNode?.readyLocalBalanceCkb ?? "0";

  return (
    <div className="min-h-screen bg-[#f8fafc]">
      {/* Clean single-row top navigation bar */}
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6">
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-2.5">
              <span className="text-[16px] font-semibold tracking-[-0.015em] text-slate-900">
                Fiber Freight
              </span>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                Testnet
              </span>
            </div>

            <nav className="flex items-center gap-1" aria-label="Primary">
              <button
                type="button"
                className={`btn-press cursor-pointer rounded-lg px-3 py-1.5 text-[13px] font-medium ${
                  tab === "orders"
                    ? "bg-slate-100 text-slate-900"
                    : "text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                }`}
                onClick={() => setTab("orders")}
              >
                Orders
              </button>
              <button
                type="button"
                className={`btn-press cursor-pointer rounded-lg px-3 py-1.5 text-[13px] font-medium ${
                  tab === "ledger"
                    ? "bg-slate-100 text-slate-900"
                    : "text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                }`}
                onClick={() => setTab("ledger")}
              >
                Ledger
              </button>
            </nav>
          </div>

          {config && (
            <button
              type="button"
              className={`btn-press inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-[12px] font-medium tabular-nums ${
                showNetwork
                  ? "border-slate-300 bg-slate-100 text-slate-900"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
              onClick={() => setShowNetwork((prev) => !prev)}
              aria-expanded={showNetwork}
              title="View Fiber testnet node details"
            >
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  healthy ? "bg-emerald-500" : "bg-rose-500"
                }`}
              />
              <span className="font-mono">
                {isSimulated ? "Simulated" : `Carrier · ${carrierBal} CKB`}
              </span>
            </button>
          )}
        </div>
      </header>

      {/* On-demand Network Details drawer */}
      {config && showNetwork && (
        <ModeBanner
          config={config}
          busy={busy}
          onRefresh={() => void loadAll()}
          onClose={() => setShowNetwork(false)}
        />
      )}

      <main className="mx-auto max-w-6xl px-6 py-8">
        {bannerError && (
          <div
            className="mb-6 flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700"
            role="alert"
          >
            <span>{bannerError}</span>
            <button
              type="button"
              className="cursor-pointer border-0 bg-transparent px-1 text-[16px] leading-none text-rose-500 hover:text-rose-800"
              onClick={() => setBannerError(null)}
              aria-label="Dismiss error"
            >
              ×
            </button>
          </div>
        )}

        {tab === "ledger" ? (
          <AccountantPanel
            shipments={shipments}
            onSelect={(id) => {
              setSelectedId(id);
              setTab("orders");
              setFeedback(null);
            }}
          />
        ) : (
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[280px_1fr]">
            {/* Clean Orders Sidebar */}
            <aside aria-label="Transport orders">
              <div className={`${CARD_CLASS} overflow-hidden`}>
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                  <h2 className="m-0 text-[13px] font-semibold text-slate-900">
                    Orders
                    <span className="ml-1.5 font-normal tabular-nums text-slate-400">
                      {shipments.length}
                    </span>
                  </h2>
                  <button
                    type="button"
                    className="btn-press cursor-pointer rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
                    onClick={startNewOrder}
                  >
                    + New
                  </button>
                </div>

                {shipments.length === 0 ? (
                  <p className="m-0 px-4 py-6 text-center text-[13px] text-slate-400">
                    No orders yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {shipments.map((s) => {
                      const isSelected = selectedId === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className={`btn-press block w-full cursor-pointer border-0 px-4 py-3 text-left transition-colors ${
                            isSelected
                              ? "bg-teal-50/60 shadow-[inset_3px_0_0_#0f766e]"
                              : "bg-white hover:bg-slate-50"
                          }`}
                          onClick={() => {
                            setSelectedId(s.id);
                            setFeedback(null);
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[13px] font-medium text-slate-900">
                              {s.origin.split(",")[0]} → {s.destination.split(",")[0]}
                            </span>
                            <span
                              className={`inline-block h-2 w-2 shrink-0 rounded-full ${STATUS_DOT_CLASSES[s.status]}`}
                              title={STATUS_LABELS[s.status]}
                            />
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2 text-[12px] text-slate-500">
                            <span className="font-mono tabular-nums">
                              {formatCents(s.agreedAmountCents, s.currency)}
                            </span>
                            <span>{STATUS_LABELS[s.status]}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </aside>

            {/* Main Focus Area */}
            <section className="min-w-0">
              {selected && config ? (
                <ShipmentDetail
                  shipment={selected}
                  paymentMode={config.paymentMode}
                  busy={busy}
                  feedback={feedback}
                  onDismissFeedback={() => setFeedback(null)}
                  onRecordPod={handleRecordPod}
                  onRegisterInvoice={handleRegisterInvoice}
                  onApproveInvoice={handleApproveInvoice}
                  onRaiseDispute={handleRaiseDispute}
                  onResolveDispute={handleResolveDispute}
                  onTriggerPayment={handleTriggerPayment}
                  onReconcile={handleReconcile}
                  onCancelInvoice={handleCancelInvoice}
                  onSimulatePayInvoice={handleSimulatePayInvoice}
                />
              ) : (
                <NewShipmentForm
                  rate={config?.eurToTestCkbRate ?? "0.01"}
                  busy={busy}
                  hasExistingShipments={shipments.length > 0}
                  onCancel={() => setSelectedId(shipments[0]?.id ?? null)}
                  onCreate={handleCreateShipment}
                />
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
};
