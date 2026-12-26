import crypto from "node:crypto";
import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  CKB_MAINNET_CHAIN_HASH,
  CKB_TESTNET_CHAIN_HASH,
} from "@fiber-freight/shared";
import { closeDatabase, openDatabase } from "../apps/worker/src/db";
import {
  FiberRpcClient,
  toHexU128,
} from "../apps/worker/src/fiber-rpc";
import {
  FiberTestnetPaymentRail,
  SimulatedPaymentRail,
} from "../apps/worker/src/payment-rail";
import { FreightPaymentService } from "../apps/worker/src/service";

interface CapturedCall {
  method: string;
  params: unknown[];
  rawBody: string;
}

function startMockFiberServer(handler: (method: string, params: unknown[]) => Promise<unknown> | unknown) {
  const calls: CapturedCall[] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", async () => {
      const body = JSON.parse(raw) as { id: number; method: string; params: unknown[] };
      calls.push({ method: body.method, params: body.params ?? [], rawBody: raw });
      try {
        const result = await handler(body.method, body.params ?? []);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
      } catch (err) {
        const e = err as { message?: string; code?: number };
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            error: { code: e.code ?? -32000, message: e.message ?? String(err) },
          }),
        );
      }
    });
  });

  return new Promise<{ url: string; calls: CapturedCall[]; close: () => Promise<void> }>(
    (resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        resolve({
          url: `http://127.0.0.1:${addr.port}`,
          calls,
          close: () => new Promise((r) => server.close(() => r())),
        });
      });
    },
  );
}

describe("Fiber RPC testnet integration & safety guards", () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    for (const c of closers.splice(0)) {
      await c();
    }
  });

  it("executes full testnet adapter flow, uses exact hex u64/u128 schema, and leaks ZERO commercial details", async () => {
    const preimage = `0x${crypto.randomBytes(32).toString("hex")}`;
    const paymentHash = `0x${crypto.createHash("sha256").update(Buffer.from(preimage.slice(2), "hex")).digest("hex")}`;
    const invoiceAddr = "fibt1mockinvoiceaddress0001";
    let storedAmountHex = "0x0";
    let paymentStatus: "Inflight" | "Success" = "Inflight";

    const carrier = await startMockFiberServer((method, params) => {
      if (method === "node_info") {
        return {
          version: "v0.11.0-rc3",
          pubkey: "02carrier",
          chain_hash: CKB_TESTNET_CHAIN_HASH,
          channel_count: "0x1",
          peers_count: "0x1",
        };
      }
      if (method === "list_channels") {
        return {
          channels: [
            {
              channel_id: "0xch1",
              is_public: true,
              is_acceptor: true,
              pubkey: "02forwarder",
              state: { state_name: "ChannelReady" },
              local_balance: toHexU128(10_000_000_000n),
              remote_balance: toHexU128(10_000_000_000n),
              enabled: true,
            },
          ],
        };
      }
      if (method === "new_invoice") {
        const p = params[0] as { amount: string; currency: string; description?: string; expiry?: string };
        expect(p.currency).toBe("Fibt");
        expect(p.amount).toMatch(/^0x[0-9a-f]+$/);
        expect(p.expiry).toMatch(/^0x[0-9a-f]+$/);
        expect(p.description).toBe("");
        storedAmountHex = p.amount;
        return {
          invoice_address: invoiceAddr,
          invoice: {
            currency: "Fibt",
            amount: p.amount,
            data: { timestamp: "0x1", payment_hash: paymentHash, attrs: [] },
          },
        };
      }
      throw new Error(`Unexpected carrier method: ${method}`);
    });
    closers.push(carrier.close);

    const forwarder = await startMockFiberServer((method, params) => {
      if (method === "node_info") {
        return {
          version: "v0.11.0-rc3",
          pubkey: "02forwarder",
          chain_hash: CKB_TESTNET_CHAIN_HASH,
          channel_count: "0x1",
          peers_count: "0x1",
        };
      }
      if (method === "list_channels") {
        return {
          channels: [
            {
              channel_id: "0xch1",
              is_public: true,
              is_acceptor: false,
              pubkey: "02carrier",
              state: { state_name: "ChannelReady" },
              local_balance: toHexU128(20_000_000_000n),
              remote_balance: toHexU128(0n),
              enabled: true,
            },
          ],
        };
      }
      if (method === "parse_invoice") {
        return {
          invoice: {
            currency: "Fibt",
            amount: storedAmountHex,
            data: { timestamp: "0x1", payment_hash: paymentHash, attrs: [] },
          },
        };
      }
      if (method === "send_payment") {
        const p = params[0] as { dry_run?: boolean; timeout?: string; custom_records?: unknown };
        expect(p.custom_records).toBeUndefined();
        expect(p.timeout).toMatch(/^0x[0-9a-f]+$/);
        if (p.dry_run) {
          return {
            payment_hash: paymentHash,
            payment_preimage: null,
            status: "Created",
            created_at: "0x1",
            last_updated_at: "0x1",
            failed_error: null,
            fee: "0x2710",
          };
        }
        paymentStatus = "Success";
        return {
          payment_hash: paymentHash,
          payment_preimage: null,
          status: "Inflight",
          created_at: "0x1",
          last_updated_at: "0x1",
          failed_error: null,
          fee: "0x2710",
        };
      }
      if (method === "get_payment") {
        return {
          payment_hash: paymentHash,
          payment_preimage: paymentStatus === "Success" ? preimage : null,
          status: paymentStatus,
          created_at: "0x1",
          last_updated_at: "0x2",
          failed_error: null,
          fee: "0x2710",
        };
      }
      throw new Error(`Unexpected forwarder method: ${method}`);
    });
    closers.push(forwarder.close);

    const db = openDatabase(":memory:");
    const service = new FreightPaymentService(
      db,
      {
        SIMULATED: new SimulatedPaymentRail(db),
        FIBER_TESTNET: new FiberTestnetPaymentRail({
          forwarderRpcUrl: forwarder.url,
          carrierRpcUrl: carrier.url,
          pollIntervalMs: 25,
          pollTimeoutMs: 1000,
        }),
      },
      { forwarderRpcUrl: forwarder.url, carrierRpcUrl: carrier.url },
    );
    service.setPaymentMode("FIBER_TESTNET");

    const order = service.createShipment({
      reference: "TO-2026-RO-RS-9001",
      forwarderName: "Danube Freight Forwarding SRL",
      carrierName: "Balkan Road Express DOO",
      carrierCountry: "Serbia (Non-EU)",
      origin: "Bucharest, RO",
      destination: "Belgrade, RS",
      agreedAmountCents: 185000,
      currency: "EUR",
    });
    await service.recordDeliveryProof(order.id, {
      cmrNumber: "CMR-SECRET-9001",
      deliveredAt: "2026-12-26T10:00:00.000Z",
      signedBy: "Marko Petrovic",
    });
    service.registerInvoice(order.id, {
      invoiceNumber: "INV-SECRET-9001",
      carrierName: "Balkan Road Express DOO",
      orderReference: "TO-2026-RO-RS-9001",
      amountCents: 185000,
      currency: "EUR",
    });
    const approved = await service.approveInvoice(order.id);
    expect(approved.paymentAttempt?.ok).toBe(true);
    expect(approved.paymentAttempt?.code).toBe("PAID");
    expect(approved.shipment.latestPayment?.mode).toBe("FIBER_TESTNET");
    expect(approved.shipment.latestPayment?.fiberPaymentHash).toBe(paymentHash);
    expect(approved.shipment.latestPayment?.fiberPaymentPreimage).toBe(preimage);
    expect(approved.shipment.latestPayment?.fiberFeeShannons).toBe("10000");

    // Privacy invariant: NO commercial fields appear in any RPC request body
    const forbiddenTerms = [
      "Danube",
      "Balkan",
      "Bucharest",
      "Belgrade",
      "1850",
      "EUR",
      "TO-2026-RO-RS-9001",
      "CMR-SECRET-9001",
      "INV-SECRET-9001",
      "Marko",
    ];
    for (const c of [...carrier.calls, ...forwarder.calls]) {
      for (const term of forbiddenTerms) {
        expect(c.rawBody, `leaked "${term}" in ${c.method}`).not.toContain(term);
      }
    }
    closeDatabase(db);
  });

  it("hard-rejects mainnet Fiber nodes and Fibb invoices", async () => {
    const mainnetNode = await startMockFiberServer((method) => {
      if (method === "node_info") {
        return {
          version: "v0.10.1",
          pubkey: "02main",
          chain_hash: CKB_MAINNET_CHAIN_HASH,
          channel_count: "0x0",
          peers_count: "0x0",
        };
      }
      if (method === "parse_invoice") {
        return {
          invoice: {
            currency: "Fibb",
            amount: "0x1",
            data: { timestamp: "0x1", payment_hash: "0x01", attrs: [] },
          },
        };
      }
      return {};
    });
    closers.push(mainnetNode.close);

    const rail = new FiberTestnetPaymentRail({ forwarderRpcUrl: mainnetNode.url });
    const status = await rail.getStatus();
    expect(status.healthy).toBe(false);
    expect(status.error).toMatch(/mainnet/i);

    const prep = await rail.prepareInvoice({
      amountShannons: 100n,
      providedInvoice: "fibb1bad",
    });
    expect(prep.ok).toBe(false);
    if (!prep.ok) {
      expect(prep.code).toBe("MAINNET_FORBIDDEN");
    }

    const client = new FiberRpcClient(mainnetNode.url);
    expect(() =>
      client.newInvoice({
        amountShannons: 100n,
        currency: "Fibb" as "Fibt",
      }),
    ).toThrow(/testnet/i);
  });

  it("NEVER silently falls back to SIMULATED when FIBER_TESTNET node is unreachable", async () => {
    const db = openDatabase(":memory:");
    const service = new FreightPaymentService(
      db,
      {
        SIMULATED: new SimulatedPaymentRail(db),
        FIBER_TESTNET: new FiberTestnetPaymentRail({
          forwarderRpcUrl: "http://127.0.0.1:19997",
          rpcTimeoutMs: 400,
        }),
      },
      { forwarderRpcUrl: "http://127.0.0.1:19997", carrierRpcUrl: null },
    );
    service.setPaymentMode("FIBER_TESTNET");

    const order = service.createShipment({
      reference: "TO-2026-NOFALLBACK",
      forwarderName: "Danube SRL",
      carrierName: "Balkan DOO",
      carrierCountry: "Serbia",
      origin: "Bucharest",
      destination: "Belgrade",
      agreedAmountCents: 10000,
      currency: "EUR",
    });
    await service.recordDeliveryProof(order.id, {
      cmrNumber: "CMR-NF",
      deliveredAt: "2026-12-26T10:00:00.000Z",
      signedBy: "Receiver",
    });
    service.registerInvoice(order.id, {
      invoiceNumber: "INV-NF",
      carrierName: "Balkan DOO",
      orderReference: "TO-2026-NOFALLBACK",
      amountCents: 10000,
      currency: "EUR",
      fiberPaymentRequest: "fibt1test",
    });
    const res = await service.approveInvoice(order.id);
    expect(res.paymentAttempt?.ok).toBe(false);
    expect(res.paymentAttempt?.code).toBe("FIBER_TESTNET_UNAVAILABLE");
    expect(res.shipment.status).toBe("PAYMENT_FAILED");
    expect(res.shipment.latestPayment?.mode).toBe("FIBER_TESTNET");
    closeDatabase(db);
  });

  it("handles Fiber RPC send_payment timeout as UNCERTAIN and reconciles via get_payment", async () => {
    const preimage = `0x${crypto.randomBytes(32).toString("hex")}`;
    const paymentHash = `0x${crypto.createHash("sha256").update(Buffer.from(preimage.slice(2), "hex")).digest("hex")}`;
    let sendCount = 0;

    const hangingNode = await startMockFiberServer(async (method, params) => {
      if (method === "node_info") {
        return {
          version: "v0.11.0-rc3",
          pubkey: "02fwd",
          chain_hash: CKB_TESTNET_CHAIN_HASH,
          channel_count: "0x1",
          peers_count: "0x1",
        };
      }
      if (method === "list_channels") {
        return {
          channels: [
            {
              channel_id: "0xch1",
              is_public: true,
              is_acceptor: false,
              pubkey: "02car",
              state: { state_name: "ChannelReady" },
              local_balance: toHexU128(20_000_000_000n),
              remote_balance: "0x0",
              enabled: true,
            },
          ],
        };
      }
      if (method === "parse_invoice") {
        return {
          invoice: {
            currency: "Fibt",
            amount: toHexU128(1_000_000_000n),
            data: { timestamp: "0x1", payment_hash: paymentHash, attrs: [] },
          },
        };
      }
      if (method === "send_payment") {
        const p = params[0] as { dry_run?: boolean };
        if (p.dry_run) {
          return {
            payment_hash: paymentHash,
            payment_preimage: null,
            status: "Created",
            created_at: "0x1",
            last_updated_at: "0x1",
            failed_error: null,
            fee: "0x0",
          };
        }
        sendCount += 1;
        // Hang longer than client timeout
        await new Promise((r) => setTimeout(r, 800));
        return { status: "Success" };
      }
      if (method === "get_payment") {
        return {
          payment_hash: paymentHash,
          payment_preimage: preimage,
          status: "Success",
          created_at: "0x1",
          last_updated_at: "0x2",
          failed_error: null,
          fee: "0x3e8",
        };
      }
      return {};
    });
    closers.push(hangingNode.close);

    const db = openDatabase(":memory:");
    const service = new FreightPaymentService(
      db,
      {
        SIMULATED: new SimulatedPaymentRail(db),
        FIBER_TESTNET: new FiberTestnetPaymentRail({
          forwarderRpcUrl: hangingNode.url,
          rpcTimeoutMs: 200,
        }),
      },
      { forwarderRpcUrl: hangingNode.url, carrierRpcUrl: null },
    );
    service.setPaymentMode("FIBER_TESTNET");

    const order = service.createShipment({
      reference: "TO-2026-TIMEOUT",
      forwarderName: "Danube SRL",
      carrierName: "Balkan DOO",
      carrierCountry: "Serbia",
      origin: "Bucharest",
      destination: "Belgrade",
      agreedAmountCents: 100000, // 10 Test CKB = 1_000_000_000 shannons
      currency: "EUR",
    });
    await service.recordDeliveryProof(order.id, {
      cmrNumber: "CMR-TO",
      deliveredAt: "2026-12-26T10:00:00.000Z",
      signedBy: "Receiver",
    });
    service.registerInvoice(order.id, {
      invoiceNumber: "INV-TO",
      carrierName: "Balkan DOO",
      orderReference: "TO-2026-TIMEOUT",
      amountCents: 100000,
      currency: "EUR",
      fiberPaymentRequest: "fibt1timeout",
    });
    const res = await service.approveInvoice(order.id);
    expect(res.paymentAttempt?.ok).toBe(false);
    expect(res.paymentAttempt?.code).toBe("UNCERTAIN");
    expect(sendCount).toBe(1);

    // Retry blocked
    const dup = await service.triggerPayment(order.id);
    expect(dup.code).toBe("DUPLICATE_PAYMENT_PREVENTED");
    expect(sendCount).toBe(1);

    // Reconcile resolves via get_payment without calling send_payment again
    const rec = await service.reconcilePayment(order.id);
    expect(rec.ok).toBe(true);
    expect(rec.code).toBe("PAID");
    expect(rec.payment?.fiberPaymentPreimage).toBe(preimage);
    expect(sendCount).toBe(1);
    closeDatabase(db);
  });

  it("sends official v0.10.1 connect_peer payload with pubkey, address, and save", async () => {
    const mock = await startMockFiberServer(() => ({}));
    closers.push(mock.close);
    const client = new FiberRpcClient(mock.url);

    await client.connectPeer({
      pubkey: "02151cbe29e378df06b44ebc0a95428fb9d5a4f36cef14cdae7b98604d2bbd1efc",
      address: "/ip4/127.0.0.1/tcp/8238",
      save: false,
    });

    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0].method).toBe("connect_peer");
    expect(mock.calls[0].params).toEqual([
      {
        pubkey: "02151cbe29e378df06b44ebc0a95428fb9d5a4f36cef14cdae7b98604d2bbd1efc",
        address: "/ip4/127.0.0.1/tcp/8238",
        save: false,
      },
    ]);
  });

  it("sends official v0.10.1 shutdown_channel payload with hex fee_rate and force: false", async () => {
    const mock = await startMockFiberServer(() => ({}));
    closers.push(mock.close);
    const client = new FiberRpcClient(mock.url);

    const closeScript = {
      code_hash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
      hash_type: "type",
      args: "0x1234567890abcdef1234567890abcdef12345678",
    };

    await client.shutdownChannel({
      channelId: "0x44d76aa6301d2898619f091c41de91a684c85fd74a99bbc61b73fea4223b9983",
      closeScript,
      feeRateShannonsPerKb: 1000n,
      force: false,
    });

    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0].method).toBe("shutdown_channel");
    expect(mock.calls[0].params).toEqual([
      {
        channel_id: "0x44d76aa6301d2898619f091c41de91a684c85fd74a99bbc61b73fea4223b9983",
        close_script: closeScript,
        fee_rate: "0x3e8",
        force: false,
      },
    ]);
  });
});
