import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { buildAccountantCsv, ACCOUNTANT_CSV_HEADERS, escapeCsvCell } from "../apps/worker/src/csv";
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
    forwarderRpcUrl: "http://127.0.0.1:19999",
    rpcTimeoutMs: 500,
    pollIntervalMs: 50,
    pollTimeoutMs: 200,
  });
  const service = new FreightPaymentService(
    db,
    { SIMULATED: sim, FIBER_TESTNET: testnet },
    { forwarderRpcUrl: "http://127.0.0.1:19999", carrierRpcUrl: null },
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

describe("FreightPaymentService workflow", () => {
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

  it("auto-triggers exactly one payment when POD arrives first, then matched invoice is approved", async () => {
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
    expect(afterApprove.paymentAttempt?.code).toBe("PAID");
    expect(afterApprove.shipment.status).toBe("PAID");
    expect(afterApprove.shipment.payments).toHaveLength(1);
    expect(afterApprove.shipment.latestPayment?.status).toBe("SUCCEEDED");
    expect(afterApprove.shipment.latestPayment?.fiberPaymentHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(afterApprove.shipment.latestPayment?.fiberPaymentPreimage).toMatch(/^0x[0-9a-f]{64}$/);

    // Verify simulated balance decreased by exactly 18.5 Test CKB (100 - 18.5 = 81.5)
    const status = await env.sim.getStatus();
    expect(status.simulatedBalanceCkb).toBe("81.5");
  });

  it("auto-triggers payout when invoice is approved first, then CMR/POD is recorded", async () => {
    const order = env.service.createShipment(SAMPLE_ORDER);
    env.service.registerInvoice(order.id, SAMPLE_INVOICE);
    const afterApprove = await env.service.approveInvoice(order.id);
    expect(afterApprove.paymentAttempt).toBeNull();
    expect(afterApprove.shipment.status).toBe("REGISTERED");

    // Manual trigger must still block without POD
    const blocked = await env.service.triggerPayment(order.id);
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe("BLOCKED_MISSING_POD");

    // Now record POD -> auto-triggers payment!
    const afterPod = await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    expect(afterPod.paymentAttempt?.ok).toBe(true);
    expect(afterPod.shipment.status).toBe("PAID");
    expect(afterPod.shipment.payments).toHaveLength(1);
  });

  it("blocks approval and payment on every type of invoice mismatch (carrier, ref, amount, currency)", async () => {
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
      await expect(env.service.approveInvoice(order.id)).rejects.toThrow(/Cannot approve mismatched invoice/);
      const pay = await env.service.triggerPayment(order.id);
      expect(pay.ok).toBe(false);
      expect(pay.code).toBe("BLOCKED_INVOICE_MISMATCH");
    }
  });

  it("blocks payment when invoice is matched but not yet approved", async () => {
    const order = env.service.createShipment(SAMPLE_ORDER);
    await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    env.service.registerInvoice(order.id, SAMPLE_INVOICE);

    const pay = await env.service.triggerPayment(order.id);
    expect(pay.ok).toBe(false);
    expect(pay.code).toBe("BLOCKED_INVOICE_UNAPPROVED");
  });

  it("blocks payment while a dispute is open and pays once resolved", async () => {
    const order = env.service.createShipment(SAMPLE_ORDER);
    env.service.registerInvoice(order.id, SAMPLE_INVOICE);
    await env.service.approveInvoice(order.id);
    env.service.raiseDispute(order.id, "2 damaged pallets in Belgrade");

    // Recording POD during dispute must NOT auto-pay
    const afterPod = await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    expect(afterPod.paymentAttempt).toBeNull();
    expect(afterPod.shipment.status).toBe("DISPUTED");

    const blocked = await env.service.triggerPayment(order.id);
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe("BLOCKED_DISPUTED");

    env.service.resolveDispute(order.id, "Claim settled separately");
    const paid = await env.service.triggerPayment(order.id);
    expect(paid.ok).toBe(true);
    expect(paid.code).toBe("PAID");
  });

  it("blocks payment on insufficient funds without deducting balance, then succeeds after top-up", async () => {
    env.service.setSimulatedBalanceCkb(5); // Need 18.5 Test CKB
    const order = env.service.createShipment(SAMPLE_ORDER);
    await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    env.service.registerInvoice(order.id, SAMPLE_INVOICE);
    const res = await env.service.approveInvoice(order.id);

    expect(res.paymentAttempt?.ok).toBe(false);
    expect(res.paymentAttempt?.code).toBe("INSUFFICIENT_FUNDS");
    expect((await env.sim.getStatus()).simulatedBalanceCkb).toBe("5");

    env.service.topUpSimulatedBalance(50); // Now 55 Test CKB
    const retry = await env.service.triggerPayment(order.id);
    expect(retry.ok).toBe(true);
    expect(retry.code).toBe("PAID");
    expect((await env.sim.getStatus()).simulatedBalanceCkb).toBe("36.5");
  });

  it("prevents duplicate payments on sequential retries and 10 concurrent calls", async () => {
    let executeCalls = 0;
    const realSim = new SimulatedPaymentRail(env.db);
    const countingRail: PaymentRail = {
      ...realSim,
      mode: "SIMULATED",
      assetLabel: realSim.assetLabel,
      getStatus: () => realSim.getStatus(),
      prepareInvoice: (p) => realSim.prepareInvoice(p),
      checkLiquidity: (p) => realSim.checkLiquidity(p),
      reconcilePayment: (p) => realSim.reconcilePayment(p),
      async executePayment(p) {
        executeCalls += 1;
        await new Promise((r) => setTimeout(r, 30));
        return realSim.executePayment(p);
      },
    };
    const svc = new FreightPaymentService(
      env.db,
      { SIMULATED: countingRail, FIBER_TESTNET: countingRail },
      { forwarderRpcUrl: "http://127.0.0.1:19999", carrierRpcUrl: null },
    );

    const order = svc.createShipment(SAMPLE_ORDER);
    await svc.recordDeliveryProof(order.id, SAMPLE_POD);
    svc.registerInvoice(order.id, SAMPLE_INVOICE);
    // Approve directly via DB so we can fire 10 concurrent triggerPayment calls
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
      Array.from({ length: 10 }, () => svc.triggerPayment(order.id, "concurrent-test")),
    );
    const successes = results.filter((r) => r.ok && r.code === "PAID");
    const dupBlocks = results.filter((r) => r.code === "DUPLICATE_PAYMENT_PREVENTED");
    expect(successes).toHaveLength(1);
    expect(dupBlocks).toHaveLength(9);
    expect(executeCalls).toBe(1);

    // Sequential retry after PAID
    const retry = await svc.triggerPayment(order.id);
    expect(retry.ok).toBe(false);
    expect(retry.code).toBe("DUPLICATE_PAYMENT_PREVENTED");
    expect(executeCalls).toBe(1);
  });

  it("handles uncertain timeouts safely and reconciles to PAID without sending twice", async () => {
    env.service.setSimulatedTimeout(true, "Success");
    const order = env.service.createShipment(SAMPLE_ORDER);
    await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    env.service.registerInvoice(order.id, SAMPLE_INVOICE);
    const res = await env.service.approveInvoice(order.id);

    expect(res.paymentAttempt?.ok).toBe(false);
    expect(res.paymentAttempt?.code).toBe("UNCERTAIN");
    expect(res.shipment.status).toBe("PAYMENT_UNCERTAIN");

    // Duplicate payment MUST be blocked while UNCERTAIN
    const blockedRetry = await env.service.triggerPayment(order.id);
    expect(blockedRetry.ok).toBe(false);
    expect(blockedRetry.code).toBe("DUPLICATE_PAYMENT_PREVENTED");

    // Reconcile resolves to PAID with original preimage, balance charged only once (81.5)
    const rec = await env.service.reconcilePayment(order.id);
    expect(rec.ok).toBe(true);
    expect(rec.code).toBe("PAID");
    expect(rec.shipment?.status).toBe("PAID");
    expect(rec.payment?.fiberPaymentPreimage).toMatch(/^0x[0-9a-f]{64}$/);
    expect((await env.sim.getStatus()).simulatedBalanceCkb).toBe("81.5");
  });

  it("reconciles uncertain timeout that resolved Failed, refunds balance, and permits safe retry", async () => {
    env.service.setSimulatedTimeout(true, "Failed");
    const order = env.service.createShipment(SAMPLE_ORDER);
    await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    env.service.registerInvoice(order.id, SAMPLE_INVOICE);
    const res = await env.service.approveInvoice(order.id);
    expect(res.paymentAttempt?.code).toBe("UNCERTAIN");
    expect((await env.sim.getStatus()).simulatedBalanceCkb).toBe("81.5");

    const rec = await env.service.reconcilePayment(order.id);
    expect(rec.ok).toBe(false);
    expect(rec.code).toBe("FIBER_PAYMENT_FAILED");
    // Refunded on reconciliation
    expect((await env.sim.getStatus()).simulatedBalanceCkb).toBe("100");

    // Retry now succeeds cleanly
    const retry = await env.service.triggerPayment(order.id);
    expect(retry.ok).toBe(true);
    expect(retry.code).toBe("PAID");
    expect((await env.sim.getStatus()).simulatedBalanceCkb).toBe("81.5");
  });

  it("persists duplicate protection and recovers in-flight payments safely across restarts", async () => {
    const dbPath = makeTempDbPath();
    tempFiles.push(dbPath);

    const run1 = createTestEnv(dbPath);
    const paidOrder = run1.service.createShipment(SAMPLE_ORDER);
    await run1.service.recordDeliveryProof(paidOrder.id, SAMPLE_POD);
    run1.service.registerInvoice(paidOrder.id, SAMPLE_INVOICE);
    const paidRes = await run1.service.approveInvoice(paidOrder.id);
    expect(paidRes.paymentAttempt?.ok).toBe(true);

    // Create a second shipment simulating a hard crash mid-flight
    const crashedOrder = run1.service.createShipment({
      ...SAMPLE_ORDER,
      reference: "TO-2026-RO-RS-1002",
    });
    await run1.service.recordDeliveryProof(crashedOrder.id, {
      ...SAMPLE_POD,
      cmrNumber: "CMR-RO-RS-1002",
    });
    run1.service.registerInvoice(crashedOrder.id, {
      ...SAMPLE_INVOICE,
      invoiceNumber: "INV-BRE-1002",
      orderReference: "TO-2026-RO-RS-1002",
    });
    const prepared = await run1.sim.prepareInvoice({
      amountShannons: BigInt(crashedOrder.settlementAmountShannons),
    });
    if (!prepared.ok) throw new Error("expected prepared invoice");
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
        id: "pay_crash1",
        shipmentId: crashedOrder.id,
        invoiceId: invRow.id,
        mode: "SIMULATED",
        commercialAmountCents: 185000,
        commercialCurrency: "EUR",
        settlementAssetLabel: "SIM",
        settlementAmountShannons: crashedOrder.settlementAmountShannons,
        status: "IN_FLIGHT",
        fiberPaymentHash: prepared.paymentHash,
        fiberInvoiceAddress: prepared.invoiceAddress,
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

    const recovered = run2.service.getShipment(crashedOrder.id)!;
    expect(recovered.status).toBe("PAYMENT_UNCERTAIN");
    expect(recovered.latestPayment?.status).toBe("UNCERTAIN");
    expect(recovered.latestPayment?.failureCode).toBe("RESTART_IN_FLIGHT");

    const blockedWhileRecovered = await run2.service.triggerPayment(crashedOrder.id);
    expect(blockedWhileRecovered.code).toBe("DUPLICATE_PAYMENT_PREVENTED");

    // Safe reconciliation resolves it to PAID
    const reconciled = await run2.service.reconcilePayment(crashedOrder.id);
    expect(reconciled.ok).toBe(true);
    expect(reconciled.code).toBe("PAID");
    closeDatabase(run2.db);
  });

  it("exports accountant CSV linking all records and escaping formula injection", async () => {
    const order = env.service.createShipment({
      ...SAMPLE_ORDER,
      carrierName: "=HYPERLINK(\"http://bad\")",
    });
    await env.service.recordDeliveryProof(order.id, SAMPLE_POD);
    env.service.registerInvoice(order.id, {
      ...SAMPLE_INVOICE,
      carrierName: "=HYPERLINK(\"http://bad\")",
    });
    await env.service.approveInvoice(order.id);
    const full = env.service.getShipment(order.id)!;

    const csv = buildAccountantCsv([full]);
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

  it("blocks approveInvoice and raiseDispute while a payment is UNCERTAIN or SUCCEEDED", async () => {
    // 1. UNCERTAIN payment locks both approveInvoice and raiseDispute
    env.service.setSimulatedTimeout(true, "Success");
    const uncertainOrder = env.service.createShipment({
      ...SAMPLE_ORDER,
      reference: "TO-2026-LOCK-UNCERTAIN",
    });
    await env.service.recordDeliveryProof(uncertainOrder.id, SAMPLE_POD);
    env.service.registerInvoice(uncertainOrder.id, {
      ...SAMPLE_INVOICE,
      orderReference: "TO-2026-LOCK-UNCERTAIN",
    });
    const uncertainRes = await env.service.approveInvoice(uncertainOrder.id);
    expect(uncertainRes.shipment.status).toBe("PAYMENT_UNCERTAIN");

    await expect(env.service.approveInvoice(uncertainOrder.id)).rejects.toThrow(
      /Cannot modify shipment details while payment .* has status UNCERTAIN/,
    );
    expect(() =>
      env.service.raiseDispute(uncertainOrder.id, "Too late while uncertain"),
    ).toThrow(
      /Cannot modify shipment details while payment .* has status UNCERTAIN/,
    );

    // 2. Reconcile to PAID -> approveInvoice remains locked too
    const rec = await env.service.reconcilePayment(uncertainOrder.id);
    expect(rec.shipment?.status).toBe("PAID");
    await expect(env.service.approveInvoice(uncertainOrder.id)).rejects.toThrow(
      /Cannot modify shipment details while payment .* has status SUCCEEDED/,
    );
  });
});
