import type http from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, type AppInstance } from "../server/app.js";

describe("HTTP API end-to-end", () => {
  let inst: AppInstance;
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    inst = createApp({ dbPath: ":memory:" });
    await new Promise<void>((resolve) => {
      server = inst.app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    inst.close();
  });

  it("runs complete Bucharest -> Belgrade shipment flow and exports accountant CSV", async () => {
    const cfgRes = await fetch(`${baseUrl}/api/config`);
    expect(cfgRes.status).toBe(200);
    const cfg = (await cfgRes.json()) as { paymentMode: string };
    expect(cfg.paymentMode).toBe("SIMULATED");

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
    const { shipment } = (await createRes.json()) as { shipment: { id: string } };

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

    const invRes = await fetch(`${baseUrl}/api/shipments/${shipment.id}/invoice`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        invoiceNumber: "INV-API-1",
        carrierName: "Balkan Road Express DOO",
        orderReference: "TO-2026-API-1",
        amountCents: 185000,
        currency: "EUR",
      }),
    });
    expect(invRes.status).toBe(200);

    const approveRes = await fetch(`${baseUrl}/api/shipments/${shipment.id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actor: "gerard-director" }),
    });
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
});
