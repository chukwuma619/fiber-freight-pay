import crypto from "node:crypto";
import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  CKB_MAINNET_CHAIN_HASH,
  CKB_TESTNET_CHAIN_HASH,
} from "@fiber-freight/shared";
import { closeDatabase, openDatabase } from "../apps/worker/src/db";
import { FiberRpcClient, toHexU128 } from "../apps/worker/src/fiber-rpc";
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

function startMockFiberServer(
  handler: (method: string, params: unknown[]) => Promise<unknown> | unknown,
) {
  const calls: CapturedCall[] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", async () => {
      const body = JSON.parse(raw) as {
        id: number;
        method: string;
        params: unknown[];
      };
      calls.push({
        method: body.method,
        params: body.params ?? [],
        rawBody: raw,
      });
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

  return new Promise<{
    url: string;
    calls: CapturedCall[];
    close: () => Promise<void>;
  }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        calls,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

describe("Carrier Fiber RPC testnet integration & safety guards", () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    for (const c of closers.splice(0)) {
      await c();
    }
  });

  it("issues zero-metadata invoice on carrier node, reports local & remote balance, and tracks Open -> Received -> Paid", async () => {
    const preimage = `0x${crypto.randomBytes(32).toString("hex")}`;
    const paymentHash = `0x${crypto
      .createHash("sha256")
      .update(Buffer.from(preimage.slice(2), "hex"))
      .digest("hex")}`;
    const invoiceAddr = "fibt1mockinvoiceaddress0001";
    let storedAmountHex = "0x0";
    let invoiceStatus: "Open" | "Received" | "Paid" = "Open";

    const carrier = await startMockFiberServer((method, params) => {
      if (method === "node_info") {
        return {
          version: "v0.10.1",
          pubkey: "02carrier0001",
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
              pubkey: "02payer",
              state: { state_name: "ChannelReady" },
              local_balance: toHexU128(3_000_000_000n), // 30 CKB received
              remote_balance: toHexU128(7_000_000_000n), // 70 CKB inbound capacity
              enabled: true,
            },
          ],
        };
      }
      if (method === "new_invoice") {
        const p = params[0] as {
          amount: string;
          currency: string;
          description?: string;
          expiry?: string;
          allow_trampoline_routing?: boolean;
        };
        expect(p.currency).toBe("Fibt");
        expect(p.amount).toMatch(/^0x[0-9a-f]+$/);
        expect(p.expiry).toBeUndefined();
        expect(p.description).toBe("");
        expect(p.allow_trampoline_routing).toBe(true);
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
      if (method === "get_invoice") {
        return {
          invoice_address: invoiceAddr,
          invoice: {
            currency: "Fibt",
            amount: storedAmountHex,
            data: { timestamp: "0x1", payment_hash: paymentHash, attrs: [] },
          },
          status: invoiceStatus,
        };
      }
      throw new Error(`Unexpected carrier method: ${method}`);
    });
    closers.push(carrier.close);

    const db = openDatabase(":memory:");
    const service = new FreightPaymentService(
      db,
      {
        SIMULATED: new SimulatedPaymentRail(db),
        FIBER_TESTNET: new FiberTestnetPaymentRail({
          carrierRpcUrl: carrier.url,
        }),
      },
      { carrierRpcUrl: carrier.url },
    );
    service.setPaymentMode("FIBER_TESTNET");

    // Check node status reports both local (received) and remote (inbound) balances
    const cfg = await service.getAppConfig();
    expect(cfg.railStatus.healthy).toBe(true);
    expect(cfg.railStatus.carrierNode?.readyLocalBalanceCkb).toBe("30");
    expect(cfg.railStatus.carrierNode?.readyRemoteBalanceCkb).toBe("70");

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
    expect(approved.paymentAttempt?.code).toBe("AWAITING_PAYMENT");
    expect(approved.shipment.latestPayment?.mode).toBe("FIBER_TESTNET");
    expect(approved.shipment.latestPayment?.fiberInvoiceAddress).toBe(
      invoiceAddr,
    );
    expect(approved.shipment.latestPayment?.fiberPaymentHash).toBe(paymentHash);

    // Open -> still awaiting
    const openCheck = await service.reconcilePayment(order.id);
    expect(openCheck.ok).toBe(false);
    expect(openCheck.code).toBe("AWAITING_PAYMENT");

    // Received -> still awaiting
    invoiceStatus = "Received";
    const receivedCheck = await service.reconcilePayment(order.id);
    expect(receivedCheck.ok).toBe(false);
    expect(receivedCheck.code).toBe("AWAITING_PAYMENT");
    expect(receivedCheck.message).toMatch(/waiting for settlement/i);

    // Paid -> settled!
    invoiceStatus = "Paid";
    const paidCheck = await service.reconcilePayment(order.id);
    expect(paidCheck.ok).toBe(true);
    expect(paidCheck.code).toBe("PAID");
    expect(paidCheck.shipment?.status).toBe("PAID");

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
    for (const c of carrier.calls) {
      for (const term of forbiddenTerms) {
        expect(c.rawBody, `leaked "${term}" in ${c.method}`).not.toContain(
          term,
        );
      }
    }
    closeDatabase(db);
  });

  it("handles Expired/Cancelled get_invoice statuses and sends cancel_invoice RPC payload", async () => {
    const paymentHash = `0x${"ab".repeat(32)}`;
    let invoiceStatus: "Open" | "Expired" | "Cancelled" = "Open";

    const carrier = await startMockFiberServer((method) => {
      if (method === "node_info") {
        return {
          version: "v0.10.1",
          pubkey: "02carrier",
          chain_hash: CKB_TESTNET_CHAIN_HASH,
          channel_count: "0x0",
          peers_count: "0x0",
        };
      }
      if (method === "new_invoice") {
        return {
          invoice_address: "fibt1expcancel",
          invoice: {
            currency: "Fibt",
            amount: toHexU128(1_000_000_000n),
            data: { timestamp: "0x1", payment_hash: paymentHash, attrs: [] },
          },
        };
      }
      if (method === "get_invoice") {
        return {
          invoice_address: "fibt1expcancel",
          invoice: {
            currency: "Fibt",
            amount: toHexU128(1_000_000_000n),
            data: { timestamp: "0x1", payment_hash: paymentHash, attrs: [] },
          },
          status: invoiceStatus,
        };
      }
      if (method === "cancel_invoice") {
        invoiceStatus = "Cancelled";
        return {
          invoice_address: "fibt1expcancel",
          invoice: {
            currency: "Fibt",
            amount: toHexU128(1_000_000_000n),
            data: { timestamp: "0x1", payment_hash: paymentHash, attrs: [] },
          },
          status: "Cancelled",
        };
      }
      return {};
    });
    closers.push(carrier.close);

    const db = openDatabase(":memory:");
    const service = new FreightPaymentService(
      db,
      {
        SIMULATED: new SimulatedPaymentRail(db),
        FIBER_TESTNET: new FiberTestnetPaymentRail({
          carrierRpcUrl: carrier.url,
        }),
      },
      { carrierRpcUrl: carrier.url },
    );
    service.setPaymentMode("FIBER_TESTNET");

    const order = service.createShipment({
      reference: "TO-2026-CANCEL",
      forwarderName: "Danube SRL",
      carrierName: "Balkan DOO",
      carrierCountry: "Serbia",
      origin: "Bucharest",
      destination: "Belgrade",
      agreedAmountCents: 100000,
      currency: "EUR",
    });
    await service.recordDeliveryProof(order.id, {
      cmrNumber: "CMR-C1",
      deliveredAt: "2026-12-26T10:00:00.000Z",
      signedBy: "Receiver",
    });
    service.registerInvoice(order.id, {
      invoiceNumber: "INV-C1",
      carrierName: "Balkan DOO",
      orderReference: "TO-2026-CANCEL",
      amountCents: 100000,
      currency: "EUR",
    });
    await service.approveInvoice(order.id);

    const cancelRes = await service.cancelInvoice(order.id);
    expect(cancelRes.ok).toBe(true);
    expect(cancelRes.code).toBe("INVOICE_CANCELLED");
    const cancelCall = carrier.calls.find((c) => c.method === "cancel_invoice");
    expect(cancelCall?.params).toEqual([{ payment_hash: paymentHash }]);

    // Reissue and expire
    invoiceStatus = "Open";
    await service.triggerPayment(order.id);
    invoiceStatus = "Expired";
    const expRes = await service.reconcilePayment(order.id);
    expect(expRes.ok).toBe(false);
    expect(expRes.code).toBe("INVOICE_EXPIRED");
    expect(expRes.shipment?.status).toBe("PAYMENT_FAILED");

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

    const rail = new FiberTestnetPaymentRail({
      carrierRpcUrl: mainnetNode.url,
    });
    const status = await rail.getStatus();
    expect(status.healthy).toBe(false);
    expect(status.error).toMatch(/mainnet/i);

    const prep = await rail.createPaymentInvoice({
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

  it("NEVER silently falls back to SIMULATED when FIBER_TESTNET carrier node is unreachable", async () => {
    const db = openDatabase(":memory:");
    const service = new FreightPaymentService(
      db,
      {
        SIMULATED: new SimulatedPaymentRail(db),
        FIBER_TESTNET: new FiberTestnetPaymentRail({
          carrierRpcUrl: "http://127.0.0.1:19997",
          rpcTimeoutMs: 400,
        }),
      },
      { carrierRpcUrl: "http://127.0.0.1:19997" },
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
    });
    const res = await service.approveInvoice(order.id);
    expect(res.paymentAttempt?.ok).toBe(false);
    expect(res.paymentAttempt?.code).toBe("FIBER_TESTNET_UNAVAILABLE");
    expect(res.shipment.status).toBe("PAYMENT_FAILED");
    expect(res.shipment.latestPayment?.mode).toBe("FIBER_TESTNET");
    closeDatabase(db);
  });

  it("keeps invoice AWAITING_PAYMENT on transient get_invoice RPC timeout", async () => {
    const paymentHash = `0x${"cd".repeat(32)}`;
    let shouldHang = false;

    const carrier = await startMockFiberServer(async (method) => {
      if (method === "node_info") {
        return {
          version: "v0.10.1",
          pubkey: "02car",
          chain_hash: CKB_TESTNET_CHAIN_HASH,
          channel_count: "0x0",
          peers_count: "0x0",
        };
      }
      if (method === "new_invoice") {
        return {
          invoice_address: "fibt1timeout",
          invoice: {
            currency: "Fibt",
            amount: toHexU128(1_000_000_000n),
            data: { timestamp: "0x1", payment_hash: paymentHash, attrs: [] },
          },
        };
      }
      if (method === "get_invoice") {
        if (shouldHang) {
          await new Promise((r) => setTimeout(r, 800));
        }
        return {
          invoice_address: "fibt1timeout",
          invoice: {
            currency: "Fibt",
            amount: toHexU128(1_000_000_000n),
            data: { timestamp: "0x1", payment_hash: paymentHash, attrs: [] },
          },
          status: "Open",
        };
      }
      return {};
    });
    closers.push(carrier.close);

    const db = openDatabase(":memory:");
    const service = new FreightPaymentService(
      db,
      {
        SIMULATED: new SimulatedPaymentRail(db),
        FIBER_TESTNET: new FiberTestnetPaymentRail({
          carrierRpcUrl: carrier.url,
          rpcTimeoutMs: 200,
        }),
      },
      { carrierRpcUrl: carrier.url },
    );
    service.setPaymentMode("FIBER_TESTNET");

    const order = service.createShipment({
      reference: "TO-2026-TIMEOUT",
      forwarderName: "Danube SRL",
      carrierName: "Balkan DOO",
      carrierCountry: "Serbia",
      origin: "Bucharest",
      destination: "Belgrade",
      agreedAmountCents: 100000,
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
    });
    await service.approveInvoice(order.id);

    shouldHang = true;
    const res = await service.reconcilePayment(order.id);
    expect(res.ok).toBe(false);
    expect(res.code).toBe("AWAITING_PAYMENT");
    expect(res.shipment?.status).toBe("AWAITING_PAYMENT");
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

  it("auto-dials Studio LSP via connect_peer when jitLspPubkey is configured and missing from list_peers", async () => {
    const lspPubkey =
      "0323292c86026e71a3a70d2b1ca5a43dee8f1d6bc3deb990c78799eafa2f71fe1e";
    const lspAddr =
      "/ip4/89.167.51.39/tcp/8228/p2p/QmbR399QwPLJTfW8QE3LukD1f5aHZENqw6CkaT2AYhZZZS";
    let connected = false;

    const mock = await startMockFiberServer((method, params) => {
      if (method === "node_info") {
        return {
          version: "0.11.0-rc3",
          pubkey: "02carrier",
          chain_hash: CKB_TESTNET_CHAIN_HASH,
          channel_count: "0x0",
          peers_count: connected ? "0x1" : "0x0",
        };
      }
      if (method === "list_channels") {
        return { channels: [] };
      }
      if (method === "list_peers") {
        return {
          peers: connected ? [{ pubkey: lspPubkey }] : [],
        };
      }
      if (method === "connect_peer") {
        expect(params).toEqual([{ address: lspAddr, save: true }]);
        connected = true;
        return {};
      }
      throw new Error(`Unexpected method: ${method}`);
    });
    closers.push(mock.close);

    const rail = new FiberTestnetPaymentRail({
      carrierRpcUrl: mock.url,
      jitLspPubkey: lspPubkey,
      jitLspMultiaddr: lspAddr,
    });
    const status = await rail.getStatus();
    expect(status.healthy).toBe(true);
    expect(status.carrierNode?.jitLspPubkey).toBe(lspPubkey);
    expect(status.carrierNode?.jitLspConnected).toBe(true);
    expect(mock.calls.filter((c) => c.method === "connect_peer")).toHaveLength(
      1,
    );
  });
});
