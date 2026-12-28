import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import {
  formatShannonsAsCkb,
  type NodeSummaryDTO,
  type PaymentMode,
  type RailStatusDTO,
} from "@fiber-freight/shared";
import { type AppDatabase } from "./db.js";
import { simulatedFiberPayments } from "./schema.js";
import {
  assertTestnetInvoice,
  assertTestnetNode,
  FiberRpcClient,
  FiberRpcNetworkError,
  FiberRpcTimeoutError,
  isChannelReady,
  MainnetForbiddenError,
  parseHexBigInt,
  WrongNetworkError,
} from "./fiber-rpc.js";

export const SIM_ASSET_LABEL = "Testnet CKB (SIMULATED — not real EUR)";
export const TESTNET_ASSET_LABEL = "Testnet CKB (Fibt — not real EUR)";

export interface CreateInvoiceResult {
  ok: true;
  invoiceAddress: string;
  paymentHash: string;
}

export interface CreateInvoiceFailure {
  ok: false;
  code:
    | "MAINNET_FORBIDDEN"
    | "WRONG_NETWORK"
    | "FIBER_TESTNET_UNAVAILABLE"
    | "INVALID_INVOICE";
  reason: string;
}

export type InvoiceCheckResult =
  | {
      outcome: "PAID";
      paymentHash: string;
      paymentPreimage: string | null;
      feeShannons: string | null;
    }
  | {
      outcome: "PENDING";
      paymentHash: string;
      invoiceStatus: "Open" | "Received" | "Unknown";
      reason: string;
    }
  | {
      outcome: "FAILED";
      code: "INVOICE_EXPIRED" | "INVOICE_CANCELLED" | "FIBER_PAYMENT_FAILED";
      reason: string;
    };

export interface PaymentRail {
  readonly mode: PaymentMode;
  readonly assetLabel: string;
  getStatus(): Promise<RailStatusDTO>;
  createPaymentInvoice(params: {
    amountShannons: bigint;
    providedInvoice?: string | null;
  }): Promise<CreateInvoiceResult | CreateInvoiceFailure>;
  checkInvoiceStatus(params: {
    paymentHash: string;
  }): Promise<InvoiceCheckResult>;
  cancelInvoice(params: {
    paymentHash: string;
  }): Promise<{ ok: boolean; reason?: string }>;
}

export class SimulatedPaymentRail implements PaymentRail {
  readonly mode: PaymentMode = "SIMULATED";
  readonly assetLabel = SIM_ASSET_LABEL;

  constructor(private readonly db: AppDatabase) {}

  async getStatus(): Promise<RailStatusDTO> {
    return {
      mode: "SIMULATED",
      healthy: true,
      assetLabel: this.assetLabel,
      carrierNode: null,
      error: null,
    };
  }

  async createPaymentInvoice(params: {
    amountShannons: bigint;
    providedInvoice?: string | null;
  }): Promise<CreateInvoiceResult | CreateInvoiceFailure> {
    if (
      params.providedInvoice &&
      params.providedInvoice.trim().startsWith("fibb")
    ) {
      return {
        ok: false,
        code: "MAINNET_FORBIDDEN",
        reason:
          "Mainnet Fiber invoice (fibb...) is forbidden even in simulated mode.",
      };
    }

    const preimageBytes = crypto.randomBytes(32);
    const preimageHex = `0x${preimageBytes.toString("hex")}`;
    const paymentHashHex = `0x${crypto
      .createHash("sha256")
      .update(preimageBytes)
      .digest("hex")}`;
    // Simulated invoice intentionally contains NO commercial details.
    const invoiceAddress =
      params.providedInvoice?.trim() || `fibt_sim_${paymentHashHex.slice(2, 26)}`;

    this.db
      .insert(simulatedFiberPayments)
      .values({
        paymentHash: paymentHashHex,
        paymentPreimage: preimageHex,
        amountShannons: params.amountShannons.toString(),
        status: "Open",
        resolvedStatus: "Open",
        feeShannons: "0",
        failedError: null,
        createdAt: new Date().toISOString(),
      })
      .onConflictDoUpdate({
        target: simulatedFiberPayments.paymentHash,
        set: {
          paymentPreimage: preimageHex,
          amountShannons: params.amountShannons.toString(),
          status: "Open",
          resolvedStatus: "Open",
          feeShannons: "0",
          failedError: null,
          createdAt: new Date().toISOString(),
        },
      })
      .run();

    return {
      ok: true,
      invoiceAddress,
      paymentHash: paymentHashHex,
    };
  }

  async checkInvoiceStatus(params: {
    paymentHash: string;
  }): Promise<InvoiceCheckResult> {
    const simRow = this.db
      .select()
      .from(simulatedFiberPayments)
      .where(eq(simulatedFiberPayments.paymentHash, params.paymentHash))
      .get();

    if (!simRow) {
      return {
        outcome: "FAILED",
        code: "FIBER_PAYMENT_FAILED",
        reason: "Simulated invoice record not found.",
      };
    }

    if (simRow.status === "Paid" || simRow.status === "Success") {
      return {
        outcome: "PAID",
        paymentHash: simRow.paymentHash,
        paymentPreimage: simRow.paymentPreimage,
        feeShannons: simRow.feeShannons,
      };
    }

    if (simRow.status === "Expired") {
      return {
        outcome: "FAILED",
        code: "INVOICE_EXPIRED",
        reason: "Simulated Fiber invoice expired before payment.",
      };
    }

    if (simRow.status === "Cancelled") {
      return {
        outcome: "FAILED",
        code: "INVOICE_CANCELLED",
        reason: "Simulated Fiber invoice was cancelled.",
      };
    }

    if (simRow.status === "Failed") {
      return {
        outcome: "FAILED",
        code: "FIBER_PAYMENT_FAILED",
        reason: simRow.failedError || "Simulated invoice payment failed.",
      };
    }

    const invoiceStatus = simRow.status === "Received" ? "Received" : "Open";
    return {
      outcome: "PENDING",
      paymentHash: simRow.paymentHash,
      invoiceStatus,
      reason:
        invoiceStatus === "Received"
          ? "Simulated payment received — settling."
          : "Awaiting payment via Fiber Studio (simulated).",
    };
  }

  async cancelInvoice(params: {
    paymentHash: string;
  }): Promise<{ ok: boolean; reason?: string }> {
    const simRow = this.db
      .select()
      .from(simulatedFiberPayments)
      .where(eq(simulatedFiberPayments.paymentHash, params.paymentHash))
      .get();

    if (!simRow) {
      return { ok: false, reason: "Simulated invoice record not found." };
    }
    if (simRow.status === "Paid" || simRow.status === "Success") {
      return { ok: false, reason: "Simulated invoice is already paid." };
    }
    if (simRow.status === "Received") {
      return {
        ok: false,
        reason: "Incoming payment already received and settling — cannot cancel.",
      };
    }

    this.db
      .update(simulatedFiberPayments)
      .set({ status: "Cancelled", resolvedStatus: "Cancelled" })
      .where(eq(simulatedFiberPayments.paymentHash, params.paymentHash))
      .run();

    return { ok: true };
  }

  markInvoicePaid(paymentHash: string): void {
    const existing = this.db
      .select({ paymentHash: simulatedFiberPayments.paymentHash })
      .from(simulatedFiberPayments)
      .where(eq(simulatedFiberPayments.paymentHash, paymentHash))
      .get();
    if (!existing) {
      throw new Error(`Simulated invoice ${paymentHash} not found.`);
    }
    this.db
      .update(simulatedFiberPayments)
      .set({ status: "Paid", resolvedStatus: "Paid" })
      .where(eq(simulatedFiberPayments.paymentHash, paymentHash))
      .run();
  }

  markInvoiceExpired(paymentHash: string): void {
    const existing = this.db
      .select({ paymentHash: simulatedFiberPayments.paymentHash })
      .from(simulatedFiberPayments)
      .where(eq(simulatedFiberPayments.paymentHash, paymentHash))
      .get();
    if (!existing) {
      throw new Error(`Simulated invoice ${paymentHash} not found.`);
    }
    this.db
      .update(simulatedFiberPayments)
      .set({ status: "Expired", resolvedStatus: "Expired" })
      .where(eq(simulatedFiberPayments.paymentHash, paymentHash))
      .run();
  }
}

export interface FiberTestnetRailOptions {
  carrierRpcUrl: string;
  rpcTimeoutMs?: number;
  jitLspPubkey?: string | null;
  jitLspMultiaddr?: string | null;
}

export class FiberTestnetPaymentRail implements PaymentRail {
  readonly mode: PaymentMode = "FIBER_TESTNET";
  readonly assetLabel = TESTNET_ASSET_LABEL;
  private readonly carrier: FiberRpcClient;
  private readonly jitLspPubkey: string | null;
  private readonly jitLspMultiaddr: string | null;
  private lastJitDialAttemptMs = 0;

  constructor(private readonly opts: FiberTestnetRailOptions) {
    this.carrier = new FiberRpcClient(opts.carrierRpcUrl.trim(), {
      timeoutMs: opts.rpcTimeoutMs ?? 15_000,
    });
    this.jitLspPubkey = opts.jitLspPubkey?.trim() || null;
    this.jitLspMultiaddr = opts.jitLspMultiaddr?.trim() || null;
  }

  private peerMatchesPubkey(
    peer: Record<string, unknown>,
    targetPubkey: string,
  ): boolean {
    const target = targetPubkey.toLowerCase().replace(/^0x/, "");
    const raw =
      typeof peer.pubkey === "string"
        ? peer.pubkey
        : typeof peer.node_id === "string"
          ? peer.node_id
          : "";
    return raw.toLowerCase().replace(/^0x/, "") === target;
  }

  private async ensureJitLspPeer(client: FiberRpcClient): Promise<boolean> {
    if (!this.jitLspPubkey) return false;
    try {
      const { peers } = await client.listPeers();
      if (peers.some((p) => this.peerMatchesPubkey(p, this.jitLspPubkey!))) {
        return true;
      }
      if (
        this.jitLspMultiaddr &&
        Date.now() - this.lastJitDialAttemptMs >= 15_000
      ) {
        this.lastJitDialAttemptMs = Date.now();
        try {
          await client.connectPeer({
            address: this.jitLspMultiaddr,
            save: true,
          });
          const after = await client.listPeers();
          return after.peers.some((p) =>
            this.peerMatchesPubkey(p, this.jitLspPubkey!),
          );
        } catch {
          // Best-effort auto-dial; status stays responsive.
        }
      }
      return false;
    } catch {
      return false;
    }
  }

  private async inspectNode(client: FiberRpcClient): Promise<NodeSummaryDTO> {
    try {
      const info = await client.nodeInfo();
      let verifiedTestnet = false;
      let netError: string | null = null;
      try {
        assertTestnetNode(info);
        verifiedTestnet = true;
      } catch (err) {
        netError = err instanceof Error ? err.message : String(err);
      }

      let readyChannelCount = 0;
      let readyLocalBalanceShannons = 0n;
      let readyRemoteBalanceShannons = 0n;
      let jitLspConnected = false;
      let channelCount = Number(parseHexBigInt(info.channel_count));
      if (verifiedTestnet) {
        try {
          const chRes = await client.listChannels({ include_closed: false });
          channelCount = chRes.channels.length;
          for (const ch of chRes.channels) {
            if (isChannelReady(ch) && ch.enabled !== false) {
              readyChannelCount += 1;
              readyLocalBalanceShannons += parseHexBigInt(ch.local_balance);
              readyRemoteBalanceShannons += parseHexBigInt(ch.remote_balance);
            }
          }
        } catch (err) {
          netError = err instanceof Error ? err.message : String(err);
        }
        if (this.jitLspPubkey) {
          jitLspConnected = await this.ensureJitLspPeer(client);
        }
      }

      return {
        rpcUrl: client.rpcUrl,
        reachable: true,
        verifiedTestnet,
        version: info.version,
        pubkey: info.pubkey,
        nodeName: info.node_name ?? null,
        chainHash: info.chain_hash,
        channelCount,
        readyChannelCount,
        peersCount: Number(parseHexBigInt(info.peers_count)),
        readyLocalBalanceShannons: readyLocalBalanceShannons.toString(),
        readyLocalBalanceCkb: formatShannonsAsCkb(
          readyLocalBalanceShannons.toString(),
        ),
        readyRemoteBalanceShannons: readyRemoteBalanceShannons.toString(),
        readyRemoteBalanceCkb: formatShannonsAsCkb(
          readyRemoteBalanceShannons.toString(),
        ),
        jitLspPubkey: this.jitLspPubkey,
        jitLspConnected,
        error: netError,
      };
    } catch (err) {
      return {
        rpcUrl: client.rpcUrl,
        reachable: false,
        verifiedTestnet: false,
        version: null,
        pubkey: null,
        nodeName: null,
        chainHash: null,
        channelCount: 0,
        readyChannelCount: 0,
        peersCount: 0,
        readyLocalBalanceShannons: "0",
        readyLocalBalanceCkb: "0",
        readyRemoteBalanceShannons: "0",
        readyRemoteBalanceCkb: "0",
        jitLspPubkey: this.jitLspPubkey,
        jitLspConnected: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async getStatus(): Promise<RailStatusDTO> {
    const carrierNode = await this.inspectNode(this.carrier);
    const healthy = carrierNode.reachable && carrierNode.verifiedTestnet;

    const error = !carrierNode.reachable
      ? `Carrier Fiber node unreachable at ${carrierNode.rpcUrl}: ${carrierNode.error}`
      : !carrierNode.verifiedTestnet
        ? carrierNode.error
        : null;

    return {
      mode: "FIBER_TESTNET",
      healthy,
      assetLabel: this.assetLabel,
      carrierNode,
      error,
    };
  }

  private mapError(err: unknown): {
    code:
      | "MAINNET_FORBIDDEN"
      | "WRONG_NETWORK"
      | "FIBER_TESTNET_UNAVAILABLE"
      | "INVALID_INVOICE";
    reason: string;
  } {
    if (err instanceof MainnetForbiddenError) {
      return { code: "MAINNET_FORBIDDEN", reason: err.message };
    }
    if (err instanceof WrongNetworkError) {
      return { code: "WRONG_NETWORK", reason: err.message };
    }
    if (
      err instanceof FiberRpcNetworkError ||
      err instanceof FiberRpcTimeoutError
    ) {
      return { code: "FIBER_TESTNET_UNAVAILABLE", reason: err.message };
    }
    return {
      code: "INVALID_INVOICE",
      reason: err instanceof Error ? err.message : String(err),
    };
  }

  async createPaymentInvoice(params: {
    amountShannons: bigint;
    providedInvoice?: string | null;
  }): Promise<CreateInvoiceResult | CreateInvoiceFailure> {
    try {
      const cInfo = await this.carrier.nodeInfo();
      assertTestnetNode(cInfo);

      const provided = params.providedInvoice?.trim() || "";
      if (provided) {
        const parsed = await this.carrier.parseInvoice(provided);
        const validated = assertTestnetInvoice(parsed, params.amountShannons);
        return {
          ok: true,
          invoiceAddress: provided,
          paymentHash: validated.paymentHash,
        };
      }

      // Privacy rule: empty description so no commercial info leaks into Fiber invoice data.
      // Omit expiry so freight invoices remain open until paid or explicitly cancelled.
      const created = await this.carrier.newInvoice({
        amountShannons: params.amountShannons,
        currency: "Fibt",
      });
      const validated = assertTestnetInvoice(
        { invoice: created.invoice },
        params.amountShannons,
      );

      return {
        ok: true,
        invoiceAddress: created.invoice_address,
        paymentHash: validated.paymentHash,
      };
    } catch (err) {
      const mapped = this.mapError(err);
      return { ok: false, code: mapped.code, reason: mapped.reason };
    }
  }

  async checkInvoiceStatus(params: {
    paymentHash: string;
  }): Promise<InvoiceCheckResult> {
    try {
      const info = await this.carrier.nodeInfo();
      assertTestnetNode(info);
      const res = await this.carrier.getInvoice(params.paymentHash);
      if (res.status === "Paid") {
        return {
          outcome: "PAID",
          paymentHash: params.paymentHash,
          paymentPreimage: null,
          feeShannons: null,
        };
      }
      if (res.status === "Expired") {
        return {
          outcome: "FAILED",
          code: "INVOICE_EXPIRED",
          reason: "Fiber testnet invoice expired before payment was completed.",
        };
      }
      if (res.status === "Cancelled") {
        return {
          outcome: "FAILED",
          code: "INVOICE_CANCELLED",
          reason: "Fiber testnet invoice was cancelled.",
        };
      }
      if (res.status === "Received") {
        return {
          outcome: "PENDING",
          paymentHash: params.paymentHash,
          invoiceStatus: "Received",
          reason:
            "Incoming payment received by carrier node — waiting for settlement.",
        };
      }
      return {
        outcome: "PENDING",
        paymentHash: params.paymentHash,
        invoiceStatus: "Open",
        reason: "Invoice is open — awaiting payment via Fiber Studio.",
      };
    } catch (err) {
      return {
        outcome: "PENDING",
        paymentHash: params.paymentHash,
        invoiceStatus: "Unknown",
        reason: `Could not reach carrier Fiber node to check invoice status: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async cancelInvoice(params: {
    paymentHash: string;
  }): Promise<{ ok: boolean; reason?: string }> {
    try {
      const info = await this.carrier.nodeInfo();
      assertTestnetNode(info);
      await this.carrier.cancelInvoice(params.paymentHash);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
