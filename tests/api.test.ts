import { serve, type ServerType } from "@hono/node-server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GET as proxyGet,
  POST as proxyPost,
} from "../apps/web/app/api/[...path]/route";
import {
  createWorkerApp,
  type WorkerAppInstance,
} from "../apps/worker/src/app";

describe("Worker backend (Hono + Drizzle), relay loop, and Next.js proxy", () => {
  let inst: WorkerAppInstance;
  let server: ServerType;
  let baseUrl: string;
  const origWorkerUrl = process.env.WORKER_URL;

  beforeEach(async () => {
    inst = createWorkerApp({ dbPath: ":memory:" });
    await new Promise<void>((resolve) => {
      server = serve(
        {
          fetch: inst.app.fetch,
          hostname: "127.0.0.1",
          port: 0,
        },
        (info) => {
          baseUrl = `http://127.0.0.1:${info.port}`;
          resolve();
        },
      );
    });
    process.env.WORKER_URL = baseUrl;
  });

  afterEach(async () => {
    process.env.WORKER_URL = origWorkerUrl;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    inst.close();
  });

  it("runs complete Bucharest -> Belgrade shipment flow on worker and exports CSV", async () => {
    const cfgRes = await fetch(`${baseUrl}/api/config`);
    expect(cfgRes.status).toBe(200);
    const cfg = (await cfgRes.json()) as {
      paymentMode: string;
      worker?: { running: boolean; tickCount: number };
    };
    expect(cfg.paymentMode).toBe("SIMULATED");
    expect(cfg.worker).toBeDefined();

    const workerStatusRes = await fetch(`${baseUrl}/api/worker/status`);
    expect(workerStatusRes.status).toBe(200);

    const createRes = await fetch(`${baseUrl}/api/shipments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reference: "TO-2026-API-1",
        forwarderName: "Danube Freight Forwarding SRL",
        carrierName: "Balkan Road Express DOO",
        carrierCountry: "Serbia (Non-EU)",
        origin: "Bucharest, RO",
        destination: "Belgrade, RS",
        agreedAmountCents: 185000,
        currency: "EUR",
      }),
    });
    expect(createRes.status).toBe(201);
    const { shipment } = (await createRes.json()) as {
      shipment: { id: string };
    };

    const podRes = await fetch(`${baseUrl}/api/shipments/${shipment.id}/pod`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        cmrNumber: "CMR-API-1",
        deliveredAt: "2026-12-26T11:00:00.000Z",
        signedBy: "Marko Petrovic",
      }),
    });
    expect(podRes.status).toBe(200);

    const invRes = await fetch(
      `${baseUrl}/api/shipments/${shipment.id}/invoice`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceNumber: "INV-API-1",
          carrierName: "Balkan Road Express DOO",
          orderReference: "TO-2026-API-1",
          amountCents: 185000,
          currency: "EUR",
        }),
      },
    );
    expect(invRes.status).toBe(200);

    const approveRes = await fetch(
      `${baseUrl}/api/shipments/${shipment.id}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actor: "gerard-director" }),
      },
    );
    expect(approveRes.status).toBe(200);
    const approved = (await approveRes.json()) as {
      paymentAttempt: { ok: boolean; code: string };
      shipment: { status: string };
    };
    expect(approved.paymentAttempt.ok).toBe(true);
    expect(approved.paymentAttempt.code).toBe("PAID");
    expect(approved.shipment.status).toBe("PAID");

    // Duplicate payment attempt returns 409
    const dupRes = await fetch(`${baseUrl}/api/shipments/${shipment.id}/pay`, {
      method: "POST",
    });
    expect(dupRes.status).toBe(409);

    // Accountant CSV endpoint
    const csvRes = await fetch(`${baseUrl}/api/accountant/export.csv`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    const csvText = await csvRes.text();
    expect(csvText).toContain("TO-2026-API-1");
    expect(csvText).toContain("INV-API-1");
    expect(csvText).toContain("CMR-API-1");
    expect(csvText).toContain("SUCCEEDED");
  });

  it("auto-reconciles UNCERTAIN payments during FiberRelayWorker.runTick()", async () => {
    inst.service.setSimulatedTimeout(true, "Success");

    const shipment = inst.service.createShipment({
      reference: "TO-2026-RELAY-1",
      forwarderName: "Danube Freight Forwarding SRL",
      carrierName: "Balkan Road Express DOO",
      carrierCountry: "Serbia (Non-EU)",
      origin: "Bucharest, RO",
      destination: "Belgrade, RS",
      agreedAmountCents: 185000,
      currency: "EUR",
    });
    await inst.service.recordDeliveryProof(shipment.id, {
      cmrNumber: "CMR-RELAY-1",
      deliveredAt: "2026-12-26T11:00:00.000Z",
      signedBy: "Marko Petrovic",
    });
    inst.service.registerInvoice(shipment.id, {
      invoiceNumber: "INV-RELAY-1",
      carrierName: "Balkan Road Express DOO",
      orderReference: "TO-2026-RELAY-1",
      amountCents: 185000,
      currency: "EUR",
    });

    const approved = await inst.service.approveInvoice(
      shipment.id,
      "finance-director",
    );
    expect(approved.shipment.status).toBe("PAYMENT_UNCERTAIN");

    await inst.worker.runTick();

    const updated = inst.service.getShipment(shipment.id);
    expect(updated?.status).toBe("PAID");
    expect(inst.worker.getStatus().autoReconciledCount).toBe(1);
    expect(inst.worker.getStatus().tickCount).toBe(1);
    expect(inst.worker.getStatus().lastFiberHealthy).toBe(true);
  });

  it("relays config, shipment creation, and CSV downloads through Next.js /api/[...path] proxy", async () => {
    const cfgRes = await proxyGet(
      new Request("http://127.0.0.1:3000/api/config"),
      { params: Promise.resolve({ path: ["config"] }) },
    );
    expect(cfgRes.status).toBe(200);
    const cfg = (await cfgRes.json()) as { paymentMode: string };
    expect(cfg.paymentMode).toBe("SIMULATED");

    const createRes = await proxyPost(
      new Request("http://127.0.0.1:3000/api/shipments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reference: "TO-2026-PROXY-1",
          forwarderName: "Danube Freight Forwarding SRL",
          carrierName: "Balkan Road Express DOO",
          carrierCountry: "Serbia (Non-EU)",
          origin: "Bucharest, RO",
          destination: "Belgrade, RS",
          agreedAmountCents: 185000,
          currency: "EUR",
        }),
      }),
      { params: Promise.resolve({ path: ["shipments"] }) },
    );
    expect(createRes.status).toBe(201);

    const csvRes = await proxyGet(
      new Request("http://127.0.0.1:3000/api/accountant/export.csv"),
      { params: Promise.resolve({ path: ["accountant", "export.csv"] }) },
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    expect(csvRes.headers.get("content-disposition")).toContain(
      "fiber-freight-accountant-export.csv",
    );
    const csvText = await csvRes.text();
    expect(csvText).toContain("TO-2026-PROXY-1");
  });

  it("does not spam PAYMENT_RECONCILE_STILL_UNCERTAIN audit rows during worker ticks", async () => {
    const customInst = createWorkerApp({
      dbPath: ":memory:",
      customRails: {
        SIMULATED: {
          mode: "SIMULATED",
          assetLabel: "SIM",
          async getStatus() {
            return {
              mode: "SIMULATED",
              healthy: true,
              assetLabel: "SIM",
              simulatedBalanceShannons: "10000000000",
              simulatedBalanceCkb: "100",
              simulatedTimeoutNext: false,
              simulatedTimeoutOutcome: "Success",
              error: null,
            };
          },
          async prepareInvoice() {
            return {
              ok: true,
              invoiceAddress: "fibt_sim_still_uncertain",
              paymentHash: "0xstilluncertain",
            };
          },
          async checkLiquidity() {
            return { ok: true, availableShannons: 10_000_000_000n };
          },
          async executePayment() {
            return {
              outcome: "UNCERTAIN",
              paymentHash: "0xstilluncertain",
              reason: "Still inflight",
            };
          },
          async reconcilePayment() {
            return {
              outcome: "UNCERTAIN",
              paymentHash: "0xstilluncertain",
              reason: "Still inflight",
            };
          },
        },
      },
    });

    try {
      const s = customInst.service.createShipment({
        reference: "TO-2026-NO-SPAM",
        forwarderName: "Danube SRL",
        carrierName: "Balkan DOO",
        carrierCountry: "Serbia",
        origin: "Bucharest, RO",
        destination: "Belgrade, RS",
        agreedAmountCents: 100000,
        currency: "EUR",
      });
      await customInst.service.recordDeliveryProof(s.id, {
        cmrNumber: "CMR-NS-1",
        deliveredAt: "2026-12-26T11:00:00.000Z",
        signedBy: "Receiver",
      });
      customInst.service.registerInvoice(s.id, {
        invoiceNumber: "INV-NS-1",
        carrierName: "Balkan DOO",
        orderReference: "TO-2026-NO-SPAM",
        amountCents: 100000,
        currency: "EUR",
      });
      await customInst.service.approveInvoice(s.id);

      await customInst.worker.runTick();
      await customInst.worker.runTick();
      await customInst.worker.runTick();

      const after = customInst.service.getShipment(s.id)!;
      const spamRows = after.auditEvents.filter(
        (e) => e.eventType === "PAYMENT_RECONCILE_STILL_UNCERTAIN",
      );
      expect(spamRows).toHaveLength(0);
      expect(customInst.worker.getStatus().tickCount).toBe(3);

      // Manual reconcile still logs the event
      await customInst.service.reconcilePayment(s.id, undefined, "operations");
      const afterManual = customInst.service.getShipment(s.id)!;
      const manualRows = afterManual.auditEvents.filter(
        (e) => e.eventType === "PAYMENT_RECONCILE_STILL_UNCERTAIN",
      );
      expect(manualRows).toHaveLength(1);
    } finally {
      customInst.close();
    }
  });
});
