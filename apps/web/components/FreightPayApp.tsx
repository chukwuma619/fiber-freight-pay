"use client";

import React, { useCallback, useEffect, useState } from "react";
import type {
  AppConfigDTO,
  CreateShipmentInput,
  PaymentAttemptResult,
  PaymentMode,
  RecordPodInput,
  RegisterInvoiceInput,
  ShipmentDTO,
} from "@fiber-freight/shared";
import * as api from "../lib/api";
import { AccountantPanel } from "./AccountantPanel";
import { ModeBanner } from "./ModeBanner";
import { NewShipmentForm } from "./NewShipmentForm";
import { ShipmentDetail } from "./ShipmentDetail";

const STATUS_DOT_CLASSES: Record<ShipmentDTO["status"], string> = {
  REGISTERED: "bg-[#c1ccd6]",
  DELIVERED: "bg-[#0b6e6d]",
  DISPUTED: "bg-[#a3262a]",
  PAYMENT_UNCERTAIN: "bg-[#9a5800]",
  PAYMENT_FAILED: "bg-[#a3262a]",
  PAID: "bg-[#146c43]",
};

export const FreightPayApp: React.FC = () => {
  const [config, setConfig] = useState<AppConfigDTO | null>(null);
  const [shipments, setShipments] = useState<ShipmentDTO[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<"workflow" | "accountant">("workflow");
  const [busy, setBusy] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<PaymentAttemptResult | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [cfg, list] = await Promise.all([api.fetchConfig(), api.fetchShipments()]);
      setConfig(cfg);
      setShipments(list);
      setSelectedId((prev) => {
        if (prev && list.some((s) => s.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
      setBannerError(null);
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

  const handleSwitchMode = (mode: PaymentMode) =>
    withBusy(async () => {
      setConfig(await api.switchMode(mode));
      setFeedback(null);
    });

  const handleTopUp = (ckb: number) =>
    withBusy(async () => {
      setConfig(await api.topUpSimBalance(ckb));
    });

  const handleSetLowBalance = () =>
    withBusy(async () => {
      setConfig(await api.setSimBalance(1));
    });

  const handleToggleTimeout = (enabled: boolean, outcome: "Success" | "Failed") =>
    withBusy(async () => {
      setConfig(await api.setSimTimeout(enabled, outcome));
    });

  const handleCreateShipment = async (input: CreateShipmentInput) => {
    setBusy(true);
    setFeedback(null);
    try {
      const created = await api.createShipment(input);
      upsertShipment(created);
      setSelectedId(created.id);
      setTab("workflow");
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

  return (
    <div className="mx-auto max-w-[1280px] px-6 pt-5 pb-12">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#0b6e6d]">
            Private Local Prototype · v1
          </div>
          <h1 className="mt-0.5 mb-1 text-[24px] font-bold tracking-[-0.02em] text-[#16222c]">
            Fiber Freight Payments
          </h1>
          <p className="m-0 max-w-[680px] text-[#566775]">
            Automated transport order matching, delivery-triggered payouts, and accountant-ready records (Bucharest → Belgrade pilot scenario).
          </p>
        </div>
        <nav
          className="flex gap-1.5 rounded-[9px] border border-[#d9e1e8] bg-white p-1"
          aria-label="Primary view"
        >
          <button
            type="button"
            className={`cursor-pointer rounded-[6px] border-0 px-3.5 py-[7px] font-semibold transition-colors ${
              tab === "workflow"
                ? "bg-[#0b6e6d] text-white"
                : "bg-transparent text-[#566775] hover:bg-[#f4f6f8]"
            }`}
            onClick={() => setTab("workflow")}
          >
            Shipments &amp; Workflow ({shipments.length})
          </button>
          <button
            type="button"
            className={`cursor-pointer rounded-[6px] border-0 px-3.5 py-[7px] font-semibold transition-colors ${
              tab === "accountant"
                ? "bg-[#0b6e6d] text-white"
                : "bg-transparent text-[#566775] hover:bg-[#f4f6f8]"
            }`}
            onClick={() => setTab("accountant")}
          >
            Accountant Ledger &amp; Scope
          </button>
        </nav>
      </header>

      {config && (
        <ModeBanner
          config={config}
          busy={busy}
          onSwitchMode={handleSwitchMode}
          onTopUp={handleTopUp}
          onSetLowBalance={handleSetLowBalance}
          onToggleTimeout={handleToggleTimeout}
          onRefresh={() => void loadAll()}
        />
      )}

      {bannerError && (
        <div
          className="mb-4 rounded-[8px] border border-[#e9b1b3] bg-[#fdeeee] px-3 py-2.5 text-[13px] text-[#a3262a]"
          role="alert"
        >
          {bannerError}
        </div>
      )}

      <main>
        {tab === "accountant" ? (
          <AccountantPanel
            shipments={shipments}
            onSelect={(id) => {
              setSelectedId(id);
              setTab("workflow");
              setFeedback(null);
            }}
          />
        ) : (
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[270px_1fr]">
            <aside>
              <div className="rounded-[10px] border border-[#d9e1e8] bg-white p-4 shadow-[0_1px_2px_rgba(16,28,38,0.05)]">
                <div className="mb-2.5 flex items-center justify-between font-bold">
                  <span>Transport Orders</span>
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center justify-center rounded-[7px] border border-[#0b6e6d] bg-[#0b6e6d] px-[9px] py-1 text-[12px] font-semibold text-white transition-colors hover:bg-[#085453]"
                    onClick={() => {
                      setSelectedId(null);
                      setFeedback(null);
                    }}
                  >
                    + New
                  </button>
                </div>
                {shipments.length === 0 ? (
                  <p className="mt-2 mb-0 text-[12px] text-[#566775]">
                    Create your first shipment on the right.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {shipments.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`w-full cursor-pointer rounded-[8px] border p-2.5 text-left text-inherit transition-colors ${
                          selectedId === s.id
                            ? "border-[#0b6e6d] bg-[#e7f4f3]"
                            : "border-[#d9e1e8] bg-[#f8fafc] hover:border-[#9ad1cf]"
                        }`}
                        onClick={() => {
                          setSelectedId(s.id);
                          setFeedback(null);
                        }}
                      >
                        <div className="flex items-center justify-between font-bold">
                          <span className="font-mono text-[0.9em]">{s.reference}</span>
                          <span
                            className={`inline-block h-2 w-2 rounded-full ${STATUS_DOT_CLASSES[s.status]}`}
                          />
                        </div>
                        <div className="my-[3px] text-[12px]">
                          {s.origin} → {s.destination}
                        </div>
                        <div className="flex justify-between text-[11px] text-[#566775]">
                          <span>
                            {(s.agreedAmountCents / 100).toFixed(2)} {s.currency}
                          </span>
                          <span>{s.status.replace("_", " ")}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </aside>

            <section>
              {selected && config ? (
                <ShipmentDetail
                  shipment={selected}
                  mode={config.paymentMode}
                  hasCarrierRpc={Boolean(config.carrierRpcUrl)}
                  busy={busy}
                  feedback={feedback}
                  onRecordPod={handleRecordPod}
                  onRegisterInvoice={handleRegisterInvoice}
                  onApproveInvoice={handleApproveInvoice}
                  onRaiseDispute={handleRaiseDispute}
                  onResolveDispute={handleResolveDispute}
                  onTriggerPayment={handleTriggerPayment}
                  onReconcile={handleReconcile}
                />
              ) : (
                <NewShipmentForm
                  rate={config?.eurToTestCkbRate ?? "0.01"}
                  busy={busy}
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
