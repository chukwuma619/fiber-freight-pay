import { Hono, type Context } from "hono";
import type { PaymentMode, WorkerStatusDTO } from "@fiber-freight/shared";
import { buildAccountantCsv } from "./csv.js";
import type { FreightPaymentService } from "./service.js";
import type { FiberRelayWorker } from "./worker-loop.js";

const DEFAULT_WORKER_STATUS: WorkerStatusDTO = {
  running: false,
  pollIntervalMs: 0,
  tickCount: 0,
  lastTickAt: null,
  lastFiberHealthy: null,
  autoReconciledCount: 0,
  lastError: null,
};

async function readJsonBody(c: Context): Promise<Record<string, unknown>> {
  const text = await c.req.text();
  if (!text.trim()) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

export function formatErrorResponse(err: unknown, c: Context): Response {
  const message = err instanceof Error ? err.message : String(err);
  const causeMsg =
    err instanceof Error && err.cause instanceof Error ? err.cause.message : "";
  const combined = `${message} ${causeMsg}`;
  const isUnique = /UNIQUE constraint failed/i.test(combined);
  const isNotFound = /not found/i.test(message);
  const status = isNotFound ? 404 : isUnique ? 409 : 400;
  return c.json({ error: message }, status);
}

export function createApiRouter(
  service: FreightPaymentService,
  worker?: FiberRelayWorker,
): Hono {
  const api = new Hono();

  api.onError((err, c) => formatErrorResponse(err, c));

  const getConfigWithWorker = async () => {
    const cfg = await service.getAppConfig();
    if (worker) {
      return { ...cfg, worker: worker.getStatus() };
    }
    return cfg;
  };

  api.get("/worker/status", (c) => {
    return c.json(worker?.getStatus() ?? DEFAULT_WORKER_STATUS);
  });

  api.get("/config", async (c) => {
    return c.json(await getConfigWithWorker());
  });

  api.post("/config/mode", async (c) => {
    const body = await readJsonBody(c);
    const mode = String(body.mode ?? "") as PaymentMode;
    service.setPaymentMode(mode);
    return c.json(await getConfigWithWorker());
  });

  api.post("/sim/topup", async (c) => {
    const body = await readJsonBody(c);
    const amountCkb = Number(body.amountCkb ?? 50);
    service.topUpSimulatedBalance(amountCkb);
    return c.json(await getConfigWithWorker());
  });

  api.post("/sim/balance", async (c) => {
    const body = await readJsonBody(c);
    const balanceCkb = Number(body.balanceCkb);
    service.setSimulatedBalanceCkb(balanceCkb);
    return c.json(await getConfigWithWorker());
  });

  api.post("/sim/timeout", async (c) => {
    const body = await readJsonBody(c);
    const enabled = Boolean(body.enabled);
    const outcome = body.outcome === "Failed" ? "Failed" : "Success";
    service.setSimulatedTimeout(enabled, outcome);
    return c.json(await getConfigWithWorker());
  });

  api.get("/shipments", (c) => {
    return c.json({ shipments: service.listShipments() });
  });

  api.post("/shipments", async (c) => {
    const body = await readJsonBody(c);
    const shipment = service.createShipment(
      {
        reference: String(body.reference ?? ""),
        forwarderName: String(body.forwarderName ?? ""),
        carrierName: String(body.carrierName ?? ""),
        carrierCountry: String(body.carrierCountry ?? "Serbia (Non-EU)"),
        origin: String(body.origin ?? ""),
        destination: String(body.destination ?? ""),
        agreedAmountCents: Number(body.agreedAmountCents),
        currency: String(body.currency ?? "EUR"),
        carrierFiberPubkey: body.carrierFiberPubkey
          ? String(body.carrierFiberPubkey)
          : null,
      },
      body.actor ? String(body.actor) : "operations",
    );
    return c.json({ shipment }, 201);
  });

  api.get("/shipments/:id", (c) => {
    const shipment = service.getShipment(String(c.req.param("id")));
    if (!shipment) {
      return c.json({ error: "Shipment not found." }, 404);
    }
    return c.json({ shipment });
  });

  api.post("/shipments/:id/pod", async (c) => {
    const body = await readJsonBody(c);
    const result = await service.recordDeliveryProof(
      String(c.req.param("id")),
      {
        cmrNumber: String(body.cmrNumber ?? ""),
        deliveredAt: String(body.deliveredAt ?? new Date().toISOString()),
        signedBy: String(body.signedBy ?? ""),
        documentHash: body.documentHash ? String(body.documentHash) : null,
        notes: body.notes ? String(body.notes) : null,
      },
      body.actor ? String(body.actor) : "warehouse",
    );
    return c.json(result);
  });

  api.post("/shipments/:id/invoice", async (c) => {
    const body = await readJsonBody(c);
    const shipment = service.registerInvoice(
      String(c.req.param("id")),
      {
        invoiceNumber: String(body.invoiceNumber ?? ""),
        carrierName: String(body.carrierName ?? ""),
        orderReference: String(body.orderReference ?? ""),
        amountCents: Number(body.amountCents),
        currency: String(body.currency ?? "EUR"),
        fiberPaymentRequest: body.fiberPaymentRequest
          ? String(body.fiberPaymentRequest)
          : null,
      },
      body.actor ? String(body.actor) : "accounts-payable",
    );
    return c.json({ shipment });
  });

  api.post("/shipments/:id/approve", async (c) => {
    const body = await readJsonBody(c);
    const actor = body.actor ? String(body.actor) : "finance-director";
    const result = await service.approveInvoice(
      String(c.req.param("id")),
      actor,
    );
    return c.json(result);
  });

  api.post("/shipments/:id/dispute", async (c) => {
    const body = await readJsonBody(c);
    const reason = String(body.reason ?? "");
    const actor = body.actor ? String(body.actor) : "operations";
    const shipment = service.raiseDispute(
      String(c.req.param("id")),
      reason,
      actor,
    );
    return c.json({ shipment });
  });

  api.post("/shipments/:id/dispute/resolve", async (c) => {
    const body = await readJsonBody(c);
    const note = String(body.note ?? "Resolved");
    const actor = body.actor ? String(body.actor) : "operations";
    const shipment = service.resolveDispute(
      String(c.req.param("id")),
      note,
      actor,
    );
    return c.json({ shipment });
  });

  api.post("/shipments/:id/pay", async (c) => {
    const body = await readJsonBody(c);
    const actor = body.actor ? String(body.actor) : "operations";
    const result = await service.triggerPayment(
      String(c.req.param("id")),
      actor,
    );
    const status = result.ok
      ? 200
      : result.code === "DUPLICATE_PAYMENT_PREVENTED"
        ? 409
        : result.code === "UNCERTAIN"
          ? 202
          : result.code === "FIBER_TESTNET_UNAVAILABLE" ||
              result.code === "MAINNET_FORBIDDEN" ||
              result.code === "WRONG_NETWORK"
            ? 503
            : 422;
    return c.json(result, status);
  });

  api.post("/shipments/:id/reconcile", async (c) => {
    const body = await readJsonBody(c);
    const paymentId = body.paymentId ? String(body.paymentId) : undefined;
    const actor = body.actor ? String(body.actor) : "operations";
    const result = await service.reconcilePayment(
      String(c.req.param("id")),
      paymentId,
      actor,
    );
    return c.json(result);
  });

  api.get("/shipments/:id/accountant.csv", (c) => {
    const shipment = service.getShipment(String(c.req.param("id")));
    if (!shipment) {
      return c.json({ error: "Shipment not found." }, 404);
    }
    const csv = buildAccountantCsv([shipment]);
    const safeRef = shipment.reference.replace(/[^A-Za-z0-9_-]/g, "_");
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="accountant-${safeRef}.csv"`,
      },
    });
  });

  api.get("/accountant/export.csv", () => {
    const shipments = service.listShipments();
    const csv = buildAccountantCsv(shipments);
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="fiber-freight-accountant-export.csv"`,
      },
    });
  });

  return api;
}
