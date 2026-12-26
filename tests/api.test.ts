import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getAccountantCsv } from "../app/api/accountant/export.csv/route";
import { GET as getConfig } from "../app/api/config/route";
import { POST as postApprove } from "../app/api/shipments/[id]/approve/route";
import { POST as postInvoice } from "../app/api/shipments/[id]/invoice/route";
import { POST as postPay } from "../app/api/shipments/[id]/pay/route";
import { POST as postPod } from "../app/api/shipments/[id]/pod/route";
import { POST as postShipment } from "../app/api/shipments/route";
import {
  createRuntime,
  setRuntimeForTesting,
  type AppRuntime,
} from "../server/runtime";

function makeJsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Next.js API route handlers end-to-end", () => {
  let runtime: AppRuntime;

  beforeEach(() => {
    runtime = createRuntime({ dbPath: ":memory:" });
    setRuntimeForTesting(runtime);
  });

  afterEach(() => {
    setRuntimeForTesting(null);
    runtime.close();
  });

  it("runs complete Bucharest -> Belgrade shipment flow and exports accountant CSV", async () => {
    const cfgRes = await getConfig();
    expect(cfgRes.status).toBe(200);
    const cfg = (await cfgRes.json()) as { paymentMode: string };
    expect(cfg.paymentMode).toBe("SIMULATED");

    const createRes = await postShipment(
      makeJsonRequest("http://127.0.0.1/api/shipments", {
        reference: "TO-2026-API-1",
        forwarderName: "Danube Freight Forwarding SRL",
        carrierName: "Balkan Road Express DOO",
        carrierCountry: "Serbia (Non-EU)",
        origin: "Bucharest, RO",
        destination: "Belgrade, RS",
        agreedAmountCents: 185000,
        currency: "EUR",
      }),
    );
    expect(createRes.status).toBe(201);
    const { shipment } = (await createRes.json()) as { shipment: { id: string } };
    const context = { params: Promise.resolve({ id: shipment.id }) };

    const podRes = await postPod(
      makeJsonRequest(`http://127.0.0.1/api/shipments/${shipment.id}/pod`, {
        cmrNumber: "CMR-API-1",
        deliveredAt: "2026-12-26T11:00:00.000Z",
        signedBy: "Marko Petrovic",
      }),
      context,
    );
    expect(podRes.status).toBe(200);

    const invRes = await postInvoice(
      makeJsonRequest(`http://127.0.0.1/api/shipments/${shipment.id}/invoice`, {
        invoiceNumber: "INV-API-1",
        carrierName: "Balkan Road Express DOO",
        orderReference: "TO-2026-API-1",
        amountCents: 185000,
        currency: "EUR",
      }),
      context,
    );
    expect(invRes.status).toBe(200);

    const approveRes = await postApprove(
      makeJsonRequest(`http://127.0.0.1/api/shipments/${shipment.id}/approve`, {
        actor: "gerard-director",
      }),
      context,
    );
    expect(approveRes.status).toBe(200);
    const approved = (await approveRes.json()) as {
      paymentAttempt: { ok: boolean; code: string };
      shipment: { status: string };
    };
    expect(approved.paymentAttempt.ok).toBe(true);
    expect(approved.paymentAttempt.code).toBe("PAID");
    expect(approved.shipment.status).toBe("PAID");

    // Duplicate payment attempt with empty POST body returns 409
    const dupRes = await postPay(
      new Request(`http://127.0.0.1/api/shipments/${shipment.id}/pay`, {
        method: "POST",
      }),
      context,
    );
    expect(dupRes.status).toBe(409);

    // Accountant CSV endpoint
    const csvRes = await getAccountantCsv();
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    const csvText = await csvRes.text();
    expect(csvText).toContain("TO-2026-API-1");
    expect(csvText).toContain("INV-API-1");
    expect(csvText).toContain("CMR-API-1");
    expect(csvText).toContain("SUCCEEDED");
  });
});
