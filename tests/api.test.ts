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
import { simulatedFiberPayments } from "../apps/worker/src/schema";
import { eq } from "drizzle-orm";

describe("Worker backend (Hono + Drizzle), invoice poller, and Next.js proxy", () => {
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

  it("runs complete Bucharest -> Belgrade invoice-QR flow on worker and exports CSV", async () => {
    const cfgRes = await fetch(`${baseUrl}/api/config`);
    expect(cfgRes.status).toBe(200);
    const cfg = (await cfgRes.json()) as {
      paymentMode: string;
      carrierRpcUrl: string;
      worker?: { running: boolean; tickCount: number };
    };
    expect(cfg.paymentMode).toBe("SIMULATED");
    expect(cfg.carrierRpcUrl).toBeTruthy();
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
      paymentAttempt: { ok: boolean; code: string; payment?: { fiberInvoiceAddress: string } };
      shipment: { status: string };
    };
    expect(approved.paymentAttempt.ok).toBe(true);
    expect(approved.paymentAttempt.code).toBe("AWAITING_PAYMENT");
    expect(approved.paymentAttempt.payment?.fiberInvoiceAddress).toMatch(/^fibt_sim_/);
    expect(approved.shipment.status).toBe("AWAITING_PAYMENT");

    // Duplicate invoice attempt returns 409
    const dupRes = await fetch(`${baseUrl}/api/shipments/${shipment.id}/pay`, {
      method: "POST",
    });
    expect(dupRes.status).toBe(409);

    // Simulate payer paying via Fiber Studio
    const simPayRes = await fetch(
      `${baseUrl}/api/shipments/${shipment.id}/sim-pay`,
      { method: "POST" },
    );
    expect(simPayRes.status).toBe(200);
    const paid = (await simPayRes.json()) as {
      ok: boolean;
      code: string;
      shipment: { status: string };
    };
    expect(paid.ok).toBe(true);
    expect(paid.code).toBe("PAID");
    expect(paid.shipment.status).toBe("PAID");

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

  it("cancels an unpaid invoice via POST /cancel-invoice and unlocks the shipment", async () => {
    const s = inst.service.createShipment({
      reference: "TO-2026-API-CANCEL",
      forwarderName: "Danube Freight Forwarding SRL",
      carrierName: "Balkan Road Express DOO",
      carrierCountry: "Serbia (Non-EU)",
      origin: "Bucharest, RO",
      destination: "Belgrade, RS",
      agreedAmountCents: 185000,
      currency: "EUR",
    });
    await inst.service.recordDeliveryProof(s.id, {
      cmrNumber: "CMR-C-API",
      deliveredAt: "2026-12-26T11:00:00.000Z",
      signedBy: "Marko Petrovic",
    });
    inst.service.registerInvoice(s.id, {
      invoiceNumber: "INV-C-API",
      carrierName: "Balkan Road Express DOO",
      orderReference: "TO-2026-API-CANCEL",
      amountCents: 185000,
      currency: "EUR",
    });
    await inst.service.approveInvoice(s.id);

    const cancelRes = await fetch(
      `${baseUrl}/api/shipments/${s.id}/cancel-invoice`,
      { method: "POST" },
    );
    expect(cancelRes.status).toBe(200);
    const cancelled = (await cancelRes.json()) as {
      ok: boolean;
      code: string;
      shipment: { status: string };
    };
    expect(cancelled.ok).toBe(true);
    expect(cancelled.code).toBe("INVOICE_CANCELLED");
    expect(cancelled.shipment.status).toBe("DELIVERED");
  });

  it("auto-settles AWAITING_PAYMENT invoices during FiberRelayWorker.runTick()", async () => {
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
    expect(approved.shipment.status).toBe("AWAITING_PAYMENT");
    const paymentHash = approved.paymentAttempt!.payment!.fiberPaymentHash!;

    // Payer pays in Fiber Studio externally
    inst.db
      .update(simulatedFiberPayments)
      .set({ status: "Paid", resolvedStatus: "Paid" })
      .where(eq(simulatedFiberPayments.paymentHash, paymentHash))
      .run();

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

  it("does not spam PAYMENT_AWAITING_CHECK audit rows during worker-reconciler or ui-poller polls", async () => {
    const s = inst.service.createShipment({
      reference: "TO-2026-NO-SPAM",
      forwarderName: "Danube SRL",
      carrierName: "Balkan DOO",
      carrierCountry: "Serbia",
      origin: "Bucharest, RO",
      destination: "Belgrade, RS",
      agreedAmountCents: 100000,
      currency: "EUR",
    });
    await inst.service.recordDeliveryProof(s.id, {
      cmrNumber: "CMR-NS-1",
      deliveredAt: "2026-12-26T11:00:00.000Z",
      signedBy: "Receiver",
    });
    inst.service.registerInvoice(s.id, {
      invoiceNumber: "INV-NS-1",
      carrierName: "Balkan DOO",
      orderReference: "TO-2026-NO-SPAM",
      amountCents: 100000,
      currency: "EUR",
    });
    await inst.service.approveInvoice(s.id);

    await inst.worker.runTick();
    await inst.worker.runTick();
    await inst.service.reconcilePayment(s.id, undefined, "ui-poller");

    const after = inst.service.getShipment(s.id)!;
    const spamRows = after.auditEvents.filter(
      (e) => e.eventType === "PAYMENT_AWAITING_CHECK",
    );
    expect(spamRows).toHaveLength(0);
    expect(inst.worker.getStatus().tickCount).toBe(2);

    // Manual reconcile still logs the event
    await inst.service.reconcilePayment(s.id, undefined, "operations");
    const afterManual = inst.service.getShipment(s.id)!;
    const manualRows = afterManual.auditEvents.filter(
      (e) => e.eventType === "PAYMENT_AWAITING_CHECK",
    );
    expect(manualRows).toHaveLength(1);
  });
});
