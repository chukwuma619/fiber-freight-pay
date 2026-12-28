import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  ACCOUNTANT_CSV_HEADERS,
  buildAccountantCsv,
  escapeCsvCell,
} from "../apps/worker/src/csv";
import {
  closeDatabase,
  openDatabase,
  recoverInFlightPayments,
} from "../apps/worker/src/db";
import { carrierInvoices, payments } from "../apps/worker/src/schema";
import {
  FiberTestnetPaymentRail,
  SimulatedPaymentRail,
  type PaymentRail,
} from "../apps/worker/src/payment-rail";
import { FreightPaymentService } from "../apps/worker/src/service";

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ffp-test-"));
  return path.join(dir, "test.sqlite");
}

function createTestEnv(dbPath = ":memory:", overrideSim?: PaymentRail) {
  const db = openDatabase(dbPath);
  recoverInFlightPayments(db);
  const sim = overrideSim ?? new SimulatedPaymentRail(db);
  const testnet = new FiberTestnetPaymentRail({
    carrierRpcUrl: "http://127.0.0.1:19999",
    rpcTimeoutMs: 500,
  });
  const service = new FreightPaymentService(
    db,
    { SIMULATED: sim, FIBER_TESTNET: testnet },
    { carrierRpcUrl: "http://127.0.0.1:19999" },
  );
  return { db, service, sim };
}

const SAMPLE_ORDER = {
  reference: "TO-2026-RO-RS-1001",
  forwarderName: "Danube Freight Forwarding SRL (Romania)",
  carrierName: "Balkan Road Express DOO (Serbia)",
  carrierCountry: "Serbia (Non-EU)",
  origin: "Bucharest, RO",
  destination: "Belgrade, RS",
  agreedAmountCents: 185000, // €1,850.00 -> 18.50 Test CKB at 0.01 rate
  currency: "EUR",
};

const SAMPLE_POD = {
  cmrNumber: "CMR-RO-RS-1001",
  deliveredAt: "2026-12-26T10:30:00.000Z",
  signedBy: "Marko Petrovic",
  documentHash: "sha256:9f4b2c71a8e0d3145b22a11c88e9a01f",
  notes: "24 Euro-pallets received intact",
};

const SAMPLE_INVOICE = {
  invoiceNumber: "INV-BRE-1001",
  carrierName: "Balkan Road Express DOO (Serbia)",
  orderReference: "TO-2026-RO-RS-1001",
  amountCents: 185000,
  currency: "EUR",
};

describe("FreightPaymentService receiver-only invoice workflow", () => {
  const tempFiles: string[] = [];
  afterEach(() => {
    for (const f of tempFiles.splice(0)) {
      fs.rmSync(path.dirname(f), { recursive: true, force: true });
    }
  });

  let env: ReturnType<typeof createTestEnv>;
  beforeEach(() => {
    env = createTestEnv();
  });

  it("issues exactly one Fiber invoice when POD arrives first, then matched invoice is approved, and settles via Fiber Studio", async () => {
    const order = env.service.createShipment(SAMPLE_ORDER);
    expect(order.settlementAmountCkb).toBe("18.5");

    const afterPod = await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    expect(afterPod.paymentAttempt).toBeNull();
    expect(afterPod.shipment.status).toBe("DELIVERED");

    const afterInv = env.service.registerInvoice(order.id, SAMPLE_INVOICE);
    expect(afterInv.invoice?.matchStatus).toBe("MATCHED");
    expect(afterInv.latestPayment).toBeNull();

    const afterApprove = await env.service.approveInvoice(order.id);
    expect(afterApprove.paymentAttempt?.ok).toBe(true);
    expect(afterApprove.paymentAttempt?.code).toBe("AWAITING_PAYMENT");
    expect(afterApprove.shipment.status).toBe("AWAITING_PAYMENT");
    expect(afterApprove.shipment.payments).toHaveLength(1);
    expect(afterApprove.shipment.latestPayment?.status).toBe("AWAITING_PAYMENT");
    expect(afterApprove.shipment.latestPayment?.fiberInvoiceAddress).toMatch(
      /^fibt_sim_[0-9a-f]{24}$/,
    );
    expect(afterApprove.shipment.latestPayment?.fiberPaymentHash).toMatch(
      /^0x[0-9a-f]{64}$/,
    );

    const settled = await env.service.simulateExternalPayment(order.id);
    expect(settled.ok).toBe(true);
    expect(settled.code).toBe("PAID");
    expect(settled.shipment?.status).toBe("PAID");
    expect(settled.payment?.status).toBe("SUCCEEDED");
    expect(settled.payment?.fiberPaymentPreimage).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("auto-generates Fiber invoice when invoice is approved first, then CMR/POD is recorded", async () => {
    const order = env.service.createShipment(SAMPLE_ORDER);
    env.service.registerInvoice(order.id, SAMPLE_INVOICE);
    const afterApprove = await env.service.approveInvoice(order.id);
    expect(afterApprove.paymentAttempt).toBeNull();
    expect(afterApprove.shipment.status).toBe("REGISTERED");

    // Manual trigger must still block without POD
    const blocked = await env.service.triggerPayment(order.id);
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe("BLOCKED_MISSING_POD");

    // Now record POD -> auto-generates invoice
    const afterPod = await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    expect(afterPod.paymentAttempt?.ok).toBe(true);
    expect(afterPod.paymentAttempt?.code).toBe("AWAITING_PAYMENT");
    expect(afterPod.shipment.status).toBe("AWAITING_PAYMENT");
    expect(afterPod.shipment.payments).toHaveLength(1);

    const settled = await env.service.simulateExternalPayment(order.id);
    expect(settled.ok).toBe(true);
    expect(settled.code).toBe("PAID");
    expect(settled.shipment?.status).toBe("PAID");
  });

  it("blocks approval and invoice generation on every type of mismatch (carrier, ref, amount, currency)", async () => {
    const order = env.service.createShipment(SAMPLE_ORDER);
    await env.service.recordDeliveryProof(order.id, SAMPLE_POD);

    const mismatches = [
      { label: "carrier", inv: { ...SAMPLE_INVOICE, carrierName: "Other Carrier SRL" } },
      { label: "reference", inv: { ...SAMPLE_INVOICE, orderReference: "TO-2026-WRONG" } },
      { label: "amount", inv: { ...SAMPLE_INVOICE, amountCents: 199000 } },
      { label: "currency", inv: { ...SAMPLE_INVOICE, currency: "USD" } },
    ];

    for (const m of mismatches) {
      const updated = env.service.registerInvoice(order.id, m.inv);
      expect(updated.invoice?.matchStatus, `expected mismatch for ${m.label}`).toBe("MISMATCHED");
      await expect(env.service.approveInvoice(order.id)).rejects.toThrow(
        /Cannot approve mismatched invoice/,
      );
      const pay = await env.service.triggerPayment(order.id);
      expect(pay.ok).toBe(false);
      expect(pay.code).toBe("BLOCKED_INVOICE_MISMATCH");
    }
  });

  it("blocks invoice generation when invoice is matched but not yet approved", async () => {
    const order = env.service.createShipment(SAMPLE_ORDER);
    await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    env.service.registerInvoice(order.id, SAMPLE_INVOICE);

    const pay = await env.service.triggerPayment(order.id);
    expect(pay.ok).toBe(false);
    expect(pay.code).toBe("BLOCKED_INVOICE_UNAPPROVED");
  });

  it("blocks invoice generation while a dispute is open and issues once resolved", async () => {
    const order = env.service.createShipment(SAMPLE_ORDER);
    env.service.registerInvoice(order.id, SAMPLE_INVOICE);
    await env.service.approveInvoice(order.id);
    env.service.raiseDispute(order.id, "2 damaged pallets in Belgrade");

    // Recording POD during dispute must NOT auto-generate invoice
    const afterPod = await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    expect(afterPod.paymentAttempt).toBeNull();
    expect(afterPod.shipment.status).toBe("DISPUTED");

    const blocked = await env.service.triggerPayment(order.id);
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe("BLOCKED_DISPUTED");

    env.service.resolveDispute(order.id, "Claim settled separately");
    const issued = await env.service.triggerPayment(order.id);
    expect(issued.ok).toBe(true);
    expect(issued.code).toBe("AWAITING_PAYMENT");

    const paid = await env.service.simulateExternalPayment(order.id);
    expect(paid.ok).toBe(true);
    expect(paid.code).toBe("PAID");
  });

  it("prevents duplicate invoices on 10 concurrent calls and sequential retries (both AWAITING_PAYMENT and PAID)", async () => {
    let createCalls = 0;
    const realSim = new SimulatedPaymentRail(env.db);
    const countingRail: PaymentRail = {
      mode: "SIMULATED",
      assetLabel: realSim.assetLabel,
      getStatus: () => realSim.getStatus(),
      checkInvoiceStatus: (p) => realSim.checkInvoiceStatus(p),
      cancelInvoice: (p) => realSim.cancelInvoice(p),
      async createPaymentInvoice(p) {
        createCalls += 1;
        await new Promise((r) => setTimeout(r, 30));
        return realSim.createPaymentInvoice(p);
      },
    };
    const svc = new FreightPaymentService(
      env.db,
      { SIMULATED: countingRail, FIBER_TESTNET: countingRail },
      { carrierRpcUrl: "http://127.0.0.1:19999" },
    );

    const order = svc.createShipment(SAMPLE_ORDER);
    await svc.recordDeliveryProof(order.id, SAMPLE_POD);
    svc.registerInvoice(order.id, SAMPLE_INVOICE);
    env.db
      .update(carrierInvoices)
      .set({
        approved: 1,
        approvedBy: "tester",
        approvedAt: new Date().toISOString(),
      })
      .where(eq(carrierInvoices.shipmentId, order.id))
      .run();

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        svc.triggerPayment(order.id, "concurrent-test"),
      ),
    );
    const issued = results.filter((r) => r.ok && r.code === "AWAITING_PAYMENT");
    const dupBlocks = results.filter(
      (r) => r.code === "DUPLICATE_PAYMENT_PREVENTED",
    );
    expect(issued).toHaveLength(1);
    expect(dupBlocks).toHaveLength(9);
    expect(createCalls).toBe(1);

    // Sequential retry while AWAITING_PAYMENT
    const retryPending = await svc.triggerPayment(order.id);
    expect(retryPending.ok).toBe(false);
    expect(retryPending.code).toBe("DUPLICATE_PAYMENT_PREVENTED");
    expect(createCalls).toBe(1);

    // Settle, then retry after PAID
    await svc.simulateExternalPayment(order.id);
    const retryPaid = await svc.triggerPayment(order.id);
    expect(retryPaid.ok).toBe(false);
    expect(retryPaid.code).toBe("DUPLICATE_PAYMENT_PREVENTED");
    expect(createCalls).toBe(1);
  });

  it("cancels an unpaid invoice safely, unlocks the order, and allows reissue — and settles instead if already paid", async () => {
    const order = env.service.createShipment(SAMPLE_ORDER);
    await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    env.service.registerInvoice(order.id, SAMPLE_INVOICE);
    const first = await env.service.approveInvoice(order.id);
    expect(first.shipment.status).toBe("AWAITING_PAYMENT");

    // Cancel unpaid invoice -> resets to DELIVERED and permits reissuing
    const cancelled = await env.service.cancelInvoice(order.id);
    expect(cancelled.ok).toBe(true);
    expect(cancelled.code).toBe("INVOICE_CANCELLED");
    expect(cancelled.shipment?.status).toBe("DELIVERED");
    expect(cancelled.shipment?.latestPayment?.status).toBe("FAILED");
    expect(cancelled.shipment?.latestPayment?.failureCode).toBe("INVOICE_CANCELLED");

    // Reissue a fresh invoice
    const reissued = await env.service.triggerPayment(order.id);
    expect(reissued.ok).toBe(true);
    expect(reissued.code).toBe("AWAITING_PAYMENT");
    expect(reissued.shipment?.payments).toHaveLength(2);

    // Simulate race: payer pays right before cancelInvoice runs
    const hash = reissued.payment!.fiberPaymentHash!;
    (env.sim as SimulatedPaymentRail).markInvoicePaid(hash);

    const cancelAfterPaid = await env.service.cancelInvoice(order.id);
    expect(cancelAfterPaid.ok).toBe(true);
    expect(cancelAfterPaid.code).toBe("PAID");
    expect(cancelAfterPaid.shipment?.status).toBe("PAID");
    expect(cancelAfterPaid.payment?.status).toBe("SUCCEEDED");
  });

  it("marks expired invoices as PAYMENT_FAILED/INVOICE_EXPIRED and permits safe reissue", async () => {
    const order = env.service.createShipment(SAMPLE_ORDER);
    await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    env.service.registerInvoice(order.id, SAMPLE_INVOICE);
    const first = await env.service.approveInvoice(order.id);
    const hash = first.paymentAttempt!.payment!.fiberPaymentHash!;

    (env.sim as SimulatedPaymentRail).markInvoiceExpired(hash);
    const checked = await env.service.reconcilePayment(order.id);
    expect(checked.ok).toBe(false);
    expect(checked.code).toBe("INVOICE_EXPIRED");
    expect(checked.shipment?.status).toBe("PAYMENT_FAILED");

    // Reissue succeeds cleanly and settles
    const second = await env.service.triggerPayment(order.id);
    expect(second.ok).toBe(true);
    expect(second.code).toBe("AWAITING_PAYMENT");

    const paid = await env.service.simulateExternalPayment(order.id);
    expect(paid.ok).toBe(true);
    expect(paid.code).toBe("PAID");
  });

  it("persists duplicate protection and recovers interrupted invoices safely across restarts", async () => {
    const dbPath = makeTempDbPath();
    tempFiles.push(dbPath);

    const run1 = createTestEnv(dbPath);
    const paidOrder = run1.service.createShipment(SAMPLE_ORDER);
    await run1.service.recordDeliveryProof(paidOrder.id, SAMPLE_POD);
    run1.service.registerInvoice(paidOrder.id, SAMPLE_INVOICE);
    await run1.service.approveInvoice(paidOrder.id);
    const paidRes = await run1.service.simulateExternalPayment(paidOrder.id);
    expect(paidRes.ok).toBe(true);

    // Order left in AWAITING_PAYMENT across restart
    const awaitingOrder = run1.service.createShipment({
      ...SAMPLE_ORDER,
      reference: "TO-2026-RO-RS-1002",
    });
    await run1.service.recordDeliveryProof(awaitingOrder.id, {
      ...SAMPLE_POD,
      cmrNumber: "CMR-RO-RS-1002",
    });
    run1.service.registerInvoice(awaitingOrder.id, {
      ...SAMPLE_INVOICE,
      invoiceNumber: "INV-BRE-1002",
      orderReference: "TO-2026-RO-RS-1002",
    });
    const issued = await run1.service.approveInvoice(awaitingOrder.id);
    expect(issued.shipment.status).toBe("AWAITING_PAYMENT");
    const awaitingHash = issued.paymentAttempt!.payment!.fiberPaymentHash!;
    (run1.sim as SimulatedPaymentRail).markInvoicePaid(awaitingHash);

    // Order crashed in RESERVED with no payment hash
    const crashedOrder = run1.service.createShipment({
      ...SAMPLE_ORDER,
      reference: "TO-2026-RO-RS-1003",
    });
    await run1.service.recordDeliveryProof(crashedOrder.id, {
      ...SAMPLE_POD,
      cmrNumber: "CMR-RO-RS-1003",
    });
    run1.service.registerInvoice(crashedOrder.id, {
      ...SAMPLE_INVOICE,
      invoiceNumber: "INV-BRE-1003",
      orderReference: "TO-2026-RO-RS-1003",
    });
    const invRow = run1.db
      .select({ id: carrierInvoices.id })
      .from(carrierInvoices)
      .where(eq(carrierInvoices.shipmentId, crashedOrder.id))
      .get();
    if (!invRow) throw new Error("expected invoice row");
    const now = new Date().toISOString();
    run1.db
      .insert(payments)
      .values({
        id: "pay_crash_nohash",
        shipmentId: crashedOrder.id,
        invoiceId: invRow.id,
        mode: "SIMULATED",
        commercialAmountCents: 185000,
        commercialCurrency: "EUR",
        settlementAssetLabel: "SIM",
        settlementAmountShannons: crashedOrder.settlementAmountShannons,
        status: "RESERVED",
        fiberPaymentHash: null,
        fiberInvoiceAddress: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    closeDatabase(run1.db);

    // Reopen DB ("restart")
    const run2 = createTestEnv(dbPath);
    const dupAfterRestart = await run2.service.triggerPayment(paidOrder.id);
    expect(dupAfterRestart.ok).toBe(false);
    expect(dupAfterRestart.code).toBe("DUPLICATE_PAYMENT_PREVENTED");

    // AWAITING_PAYMENT survives restart and settles on reconcile
    const awaitingAfterRestart = run2.service.getShipment(awaitingOrder.id)!;
    expect(awaitingAfterRestart.status).toBe("AWAITING_PAYMENT");
    const settled = await run2.service.reconcilePayment(awaitingOrder.id);
    expect(settled.ok).toBe(true);
    expect(settled.code).toBe("PAID");

    // RESERVED with no hash recovered to FAILED so it can retry cleanly
    const crashedAfterRestart = run2.service.getShipment(crashedOrder.id)!;
    expect(crashedAfterRestart.status).toBe("PAYMENT_FAILED");
    expect(crashedAfterRestart.latestPayment?.failureCode).toBe(
      "CRASHED_BEFORE_INVOICE",
    );
    closeDatabase(run2.db);
  });

  it("exports accountant CSV with AWAITING_PAYMENT note, SUCCEEDED settlement row, and formula-injection escaping", async () => {
    const order = env.service.createShipment({
      ...SAMPLE_ORDER,
      carrierName: '=HYPERLINK("http://bad")',
    });
    await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    env.service.registerInvoice(order.id, {
      ...SAMPLE_INVOICE,
      carrierName: '=HYPERLINK("http://bad")',
    });
    await env.service.approveInvoice(order.id);

    const awaitingCsv = buildAccountantCsv([env.service.getShipment(order.id)!]);
    expect(awaitingCsv).toContain("AWAITING_PAYMENT");
    expect(awaitingCsv).toContain(
      "Fiber invoice issued — awaiting payment via Fiber Studio",
    );

    await env.service.simulateExternalPayment(order.id);
    const csv = buildAccountantCsv([env.service.getShipment(order.id)!]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).trim().split("\r\n");
    expect(lines[0]).toBe(ACCOUNTANT_CSV_HEADERS.join(","));
    expect(lines[1]).toContain(order.reference);
    expect(lines[1]).toContain("INV-BRE-1001");
    expect(lines[1]).toContain("CMR-RO-RS-1001");
    expect(lines[1]).toContain("SUCCEEDED");
    expect(lines[1]).toContain("1850.00,EUR");
    expect(lines[1]).toContain("SIMULATED");
    expect(lines[1]).toContain("not real EUR");
    expect(escapeCsvCell("=1+1")).toBe("'=1+1");
  });

  it("blocks approveInvoice and raiseDispute while a payment is AWAITING_PAYMENT or SUCCEEDED", async () => {
    const order = env.service.createShipment({
      ...SAMPLE_ORDER,
      reference: "TO-2026-LOCK-AWAITING",
    });
    await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    env.service.registerInvoice(order.id, {
      ...SAMPLE_INVOICE,
      orderReference: "TO-2026-LOCK-AWAITING",
    });
    const issued = await env.service.approveInvoice(order.id);
    expect(issued.shipment.status).toBe("AWAITING_PAYMENT");

    await expect(env.service.approveInvoice(order.id)).rejects.toThrow(
      /Cannot modify shipment details while payment .* has status AWAITING_PAYMENT/,
    );
    expect(() =>
      env.service.raiseDispute(order.id, "Too late while invoice open"),
    ).toThrow(
      /Cannot modify shipment details while payment .* has status AWAITING_PAYMENT/,
    );

    const paid = await env.service.simulateExternalPayment(order.id);
    expect(paid.shipment?.status).toBe("PAID");
    await expect(env.service.approveInvoice(order.id)).rejects.toThrow(
      /Cannot modify shipment details while payment .* has status SUCCEEDED/,
    );
  });
});
