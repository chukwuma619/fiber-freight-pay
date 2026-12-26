import { Router, type Request, type Response } from "express";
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

function asyncHandler(
  fn: (req: Request, res: Response) => Promise<void> | void,
) {
  return (req: Request, res: Response) => {
    Promise.resolve(fn(req, res)).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      const isUnique = /UNIQUE constraint failed/i.test(message);
      const isNotFound = /not found/i.test(message);
      const status = isNotFound ? 404 : isUnique ? 409 : 400;
      res.status(status).json({ error: message });
    });
  };
}

export function createApiRouter(
  service: FreightPaymentService,
  worker?: FiberRelayWorker,
): Router {
  const router = Router();

  const getConfigWithWorker = async () => {
    const cfg = await service.getAppConfig();
    if (worker) {
      return { ...cfg, worker: worker.getStatus() };
    }
    return cfg;
  };

  router.get(
    "/worker/status",
    asyncHandler((_req, res) => {
      res.json(worker?.getStatus() ?? DEFAULT_WORKER_STATUS);
    }),
  );

  router.get(
    "/config",
    asyncHandler(async (_req, res) => {
      res.json(await getConfigWithWorker());
    }),
  );

  router.post(
    "/config/mode",
    asyncHandler(async (req, res) => {
      const mode = String(req.body?.mode ?? "") as PaymentMode;
      service.setPaymentMode(mode);
      res.json(await getConfigWithWorker());
    }),
  );

  router.post(
    "/sim/topup",
    asyncHandler(async (req, res) => {
      const amountCkb = Number(req.body?.amountCkb ?? 50);
      service.topUpSimulatedBalance(amountCkb);
      res.json(await getConfigWithWorker());
    }),
  );

  router.post(
    "/sim/balance",
    asyncHandler(async (req, res) => {
      const balanceCkb = Number(req.body?.balanceCkb);
      service.setSimulatedBalanceCkb(balanceCkb);
      res.json(await getConfigWithWorker());
    }),
  );

  router.post(
    "/sim/timeout",
    asyncHandler(async (req, res) => {
      const enabled = Boolean(req.body?.enabled);
      const outcome = req.body?.outcome === "Failed" ? "Failed" : "Success";
      service.setSimulatedTimeout(enabled, outcome);
      res.json(await getConfigWithWorker());
    }),
  );

  router.get(
    "/shipments",
    asyncHandler((_req, res) => {
      res.json({ shipments: service.listShipments() });
    }),
  );

  router.post(
    "/shipments",
    asyncHandler((req, res) => {
      const body = req.body ?? {};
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
      res.status(201).json({ shipment });
    }),
  );

  router.get(
    "/shipments/:id",
    asyncHandler((req, res) => {
      const shipment = service.getShipment(String(req.params.id));
      if (!shipment) {
        res.status(404).json({ error: "Shipment not found." });
        return;
      }
      res.json({ shipment });
    }),
  );

  router.post(
    "/shipments/:id/pod",
    asyncHandler(async (req, res) => {
      const body = req.body ?? {};
      const result = await service.recordDeliveryProof(
        String(req.params.id),
        {
          cmrNumber: String(body.cmrNumber ?? ""),
          deliveredAt: String(body.deliveredAt ?? new Date().toISOString()),
          signedBy: String(body.signedBy ?? ""),
          documentHash: body.documentHash ? String(body.documentHash) : null,
          notes: body.notes ? String(body.notes) : null,
        },
        body.actor ? String(body.actor) : "warehouse",
      );
      res.json(result);
    }),
  );

  router.post(
    "/shipments/:id/invoice",
    asyncHandler((req, res) => {
      const body = req.body ?? {};
      const shipment = service.registerInvoice(
        String(req.params.id),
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
      res.json({ shipment });
    }),
  );

  router.post(
    "/shipments/:id/approve",
    asyncHandler(async (req, res) => {
      const actor = req.body?.actor ? String(req.body.actor) : "finance-director";
      const result = await service.approveInvoice(String(req.params.id), actor);
      res.json(result);
    }),
  );

  router.post(
    "/shipments/:id/dispute",
    asyncHandler((req, res) => {
      const reason = String(req.body?.reason ?? "");
      const actor = req.body?.actor ? String(req.body.actor) : "operations";
      const shipment = service.raiseDispute(String(req.params.id), reason, actor);
      res.json({ shipment });
    }),
  );

  router.post(
    "/shipments/:id/dispute/resolve",
    asyncHandler((req, res) => {
      const note = String(req.body?.note ?? "Resolved");
      const actor = req.body?.actor ? String(req.body.actor) : "operations";
      const shipment = service.resolveDispute(String(req.params.id), note, actor);
      res.json({ shipment });
    }),
  );

  router.post(
    "/shipments/:id/pay",
    asyncHandler(async (req, res) => {
      const actor = req.body?.actor ? String(req.body.actor) : "operations";
      const result = await service.triggerPayment(String(req.params.id), actor);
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
      res.status(status).json(result);
    }),
  );

  router.post(
    "/shipments/:id/reconcile",
    asyncHandler(async (req, res) => {
      const paymentId = req.body?.paymentId ? String(req.body.paymentId) : undefined;
      const actor = req.body?.actor ? String(req.body.actor) : "operations";
      const result = await service.reconcilePayment(
        String(req.params.id),
        paymentId,
        actor,
      );
      res.json(result);
    }),
  );

  router.get(
    "/shipments/:id/accountant.csv",
    asyncHandler((req, res) => {
      const shipment = service.getShipment(String(req.params.id));
      if (!shipment) {
        res.status(404).json({ error: "Shipment not found." });
        return;
      }
      const csv = buildAccountantCsv([shipment]);
      const safeRef = shipment.reference.replace(/[^A-Za-z0-9_-]/g, "_");
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="accountant-${safeRef}.csv"`,
      );
      res.send(csv);
    }),
  );

  router.get(
    "/accountant/export.csv",
    asyncHandler((_req, res) => {
      const shipments = service.listShipments();
      const csv = buildAccountantCsv(shipments);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="fiber-freight-accountant-export.csv"`,
      );
      res.send(csv);
    }),
  );

  return router;
}
