import React, { useCallback, useEffect, useState } from "react";
import type {
  AppConfigDTO,
  CreateShipmentInput,
  PaymentAttemptResult,
  PaymentMode,
  RecordPodInput,
  RegisterInvoiceInput,
  ShipmentDTO,
} from "../../shared/types";
import * as api from "./api";
import { AccountantPanel } from "./components/AccountantPanel";
import { ModeBanner } from "./components/ModeBanner";
import { NewShipmentForm } from "./components/NewShipmentForm";
import { ShipmentDetail } from "./components/ShipmentDetail";

export const App: React.FC = () => {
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
    <div className="app-shell">
      <header className="app-header">
        <div>
          <div className="app-header__kicker">Private Local Prototype · v1</div>
          <h1>Fiber Freight Payments</h1>
          <p className="app-header__sub">
            Automated transport order matching, delivery-triggered payouts, and accountant-ready records (Bucharest → Belgrade pilot scenario).
          </p>
        </div>
        <nav className="tabs" aria-label="Primary view">
          <button
            type="button"
            className={`tab ${tab === "workflow" ? "tab--active" : ""}`}
            onClick={() => setTab("workflow")}
          >
            Shipments &amp; Workflow ({shipments.length})
          </button>
          <button
            type="button"
            className={`tab ${tab === "accountant" ? "tab--active" : ""}`}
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
        <div className="alert alert--error" role="alert">
          {bannerError}
        </div>
      )}

      <main className="app-main">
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
          <div className="workspace">
            <aside className="sidebar">
              <div className="card sidebar__list">
                <div className="sidebar__title">
                  <span>Transport Orders</span>
                  <button
                    type="button"
                    className="btn btn--xs btn--primary"
                    onClick={() => {
                      setSelectedId(null);
                      setFeedback(null);
                    }}
                  >
                    + New
                  </button>
                </div>
                {shipments.length === 0 ? (
                  <p className="muted-xs" style={{ margin: "0.5rem 0 0" }}>
                    Create your first shipment on the right.
                  </p>
                ) : (
                  <div className="order-list">
                    {shipments.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`order-item ${selectedId === s.id ? "order-item--active" : ""}`}
                        onClick={() => {
                          setSelectedId(s.id);
                          setFeedback(null);
                        }}
                      >
                        <div className="order-item__top">
                          <span className="mono">{s.reference}</span>
                          <span className={`dot-status dot-status--${s.status.toLowerCase()}`} />
                        </div>
                        <div className="order-item__route">
                          {s.origin} → {s.destination}
                        </div>
                        <div className="order-item__meta">
                          <span>{(s.agreedAmountCents / 100).toFixed(2)} {s.currency}</span>
                          <span>{s.status.replace("_", " ")}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </aside>

            <section className="content">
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
