import crypto from "node:crypto";
import { type DatabaseSync } from "node:sqlite";
import {
  formatShannonsAsCkb,
  type NodeSummaryDTO,
  type PaymentMode,
  type RailStatusDTO,
} from "@fiber-freight/shared";
import { getSetting, setSetting, withImmediateTransaction } from "./db.js";
import {
  assertTestnetInvoice,
  assertTestnetNode,
  FiberRpcClient,
  FiberRpcError,
  FiberRpcNetworkError,
  FiberRpcTimeoutError,
  isChannelReady,
  MainnetForbiddenError,
  parseHexBigInt,
  WrongNetworkError,
} from "./fiber-rpc.js";

export const SIM_ASSET_LABEL = "Testnet CKB (SIMULATED — not real EUR)";
export const TESTNET_ASSET_LABEL = "Testnet CKB (Fibt — not real EUR)";

export interface PrepareInvoiceResult {
  ok: true;
  invoiceAddress: string;
  paymentHash: string;
}

export interface PrepareInvoiceFailure {
  ok: false;
  code:
    | "MAINNET_FORBIDDEN"
    | "WRONG_NETWORK"
    | "FIBER_TESTNET_UNAVAILABLE"
    | "CARRIER_INVOICE_REQUIRED"
    | "INVALID_INVOICE";
  reason: string;
}

export interface LiquidityCheckResult {
  ok: boolean;
  availableShannons: bigint;
  code?: "INSUFFICIENT_FUNDS" | "FIBER_TESTNET_UNAVAILABLE" | "MAINNET_FORBIDDEN" | "WRONG_NETWORK";
  reason?: string;
}

export type PaymentExecutionResult =
  | {
      outcome: "SUCCEEDED";
      paymentHash: string;
      paymentPreimage: string;
      feeShannons: string;
    }
  | {
      outcome: "FAILED";
      code:
        | "INSUFFICIENT_FUNDS"
        | "FIBER_PAYMENT_FAILED"
        | "FIBER_TESTNET_UNAVAILABLE"
        | "MAINNET_FORBIDDEN"
        | "WRONG_NETWORK";
      reason: string;
    }
  | {
      outcome: "UNCERTAIN";
      paymentHash: string;
      reason: string;
    };

export type PaymentReconcileResult =
  | {
      outcome: "SUCCEEDED";
      paymentHash: string;
      paymentPreimage: string;
      feeShannons: string;
    }
  | {
      outcome: "FAILED";
      code: string;
      reason: string;
    }
  | {
      outcome: "UNCERTAIN";
      paymentHash: string;
      reason: string;
    };

export interface PaymentRail {
  readonly mode: PaymentMode;
  readonly assetLabel: string;
  getStatus(): Promise<RailStatusDTO>;
  prepareInvoice(params: {
    amountShannons: bigint;
    providedInvoice?: string | null;
  }): Promise<PrepareInvoiceResult | PrepareInvoiceFailure>;
  checkLiquidity(params: {
    amountShannons: bigint;
    invoiceAddress: string;
  }): Promise<LiquidityCheckResult>;
  executePayment(params: {
    invoiceAddress: string;
    paymentHash: string;
    amountShannons: bigint;
  }): Promise<PaymentExecutionResult>;
  reconcilePayment(params: {
    paymentHash: string;
  }): Promise<PaymentReconcileResult>;
}

export class SimulatedPaymentRail implements PaymentRail {
  readonly mode: PaymentMode = "SIMULATED";
  readonly assetLabel = SIM_ASSET_LABEL;
  private readonly simFeeShannons = 100_000n; // 0.001 Test CKB

  constructor(private readonly db: DatabaseSync) {}

  async getStatus(): Promise<RailStatusDTO> {
    const balanceStr = getSetting(this.db, "sim_balance_shannons", "0");
    const timeoutNext = getSetting(this.db, "sim_timeout_next", "0") === "1";
    const timeoutOutcome =
      getSetting(this.db, "sim_timeout_outcome", "Success") === "Failed"
        ? "Failed"
        : "Success";
    return {
      mode: "SIMULATED",
      healthy: true,
      assetLabel: this.assetLabel,
      simulatedBalanceShannons: balanceStr,
      simulatedBalanceCkb: formatShannonsAsCkb(balanceStr),
      simulatedTimeoutNext: timeoutNext,
      simulatedTimeoutOutcome: timeoutOutcome,
      error: null,
    };
  }

  async prepareInvoice(params: {
    amountShannons: bigint;
    providedInvoice?: string | null;
  }): Promise<PrepareInvoiceResult | PrepareInvoiceFailure> {
    if (params.providedInvoice && params.providedInvoice.trim().startsWith("fibb")) {
      return {
        ok: false,
        code: "MAINNET_FORBIDDEN",
        reason: "Mainnet Fiber invoice (fibb...) is forbidden even in simulated mode.",
      };
    }
    const preimageBytes = crypto.randomBytes(32);
    const preimageHex = `0x${preimageBytes.toString("hex")}`;
    const paymentHashHex = `0x${crypto
      .createHash("sha256")
      .update(preimageBytes)
      .digest("hex")}`;
    // Simulated invoice intentionally contains NO commercial details.
    const invoiceAddress = `fibt_sim_${paymentHashHex.slice(2, 26)}`;

    this.db
      .prepare(
        `INSERT OR REPLACE INTO simulated_fiber_payments
          (payment_hash, payment_preimage, amount_shannons, status, resolved_status, fee_shannons, failed_error, created_at)
         VALUES (?, ?, ?, 'Inflight', 'Success', ?, NULL, ?)`,
      )
      .run(
        paymentHashHex,
        preimageHex,
        params.amountShannons.toString(),
        this.simFeeShannons.toString(),
        new Date().toISOString(),
      );

    return {
      ok: true,
      invoiceAddress,
      paymentHash: paymentHashHex,
    };
  }

  async checkLiquidity(params: {
    amountShannons: bigint;
    invoiceAddress: string;
  }): Promise<LiquidityCheckResult> {
    const balance = BigInt(getSetting(this.db, "sim_balance_shannons", "0"));
    if (balance < params.amountShannons) {
      return {
        ok: false,
        availableShannons: balance,
        code: "INSUFFICIENT_FUNDS",
        reason: `Insufficient simulated balance: need ${formatShannonsAsCkb(params.amountShannons.toString())} Test CKB, have ${formatShannonsAsCkb(balance.toString())} Test CKB.`,
      };
    }
    return {
      ok: true,
      availableShannons: balance,
    };
  }

  async executePayment(params: {
    invoiceAddress: string;
    paymentHash: string;
    amountShannons: bigint;
  }): Promise<PaymentExecutionResult> {
    return withImmediateTransaction(this.db, () => {
      const balance = BigInt(getSetting(this.db, "sim_balance_shannons", "0"));
      if (balance < params.amountShannons) {
        return {
          outcome: "FAILED",
          code: "INSUFFICIENT_FUNDS",
          reason: `Insufficient simulated balance: need ${formatShannonsAsCkb(params.amountShannons.toString())} Test CKB, have ${formatShannonsAsCkb(balance.toString())} Test CKB.`,
        };
      }

      const simRow = this.db
        .prepare(
          `SELECT payment_hash, payment_preimage, fee_shannons
           FROM simulated_fiber_payments
           WHERE payment_hash = ?`,
        )
        .get(params.paymentHash) as
        | { payment_hash: string; payment_preimage: string; fee_shannons: string }
        | undefined;

      if (!simRow) {
        return {
          outcome: "FAILED",
          code: "FIBER_PAYMENT_FAILED",
          reason: "Simulated invoice record missing.",
        };
      }

      // Reserve funds from simulated wallet immediately on dispatch.
      const nextBalance = balance - params.amountShannons;
      setSetting(this.db, "sim_balance_shannons", nextBalance.toString());

      const shouldTimeout = getSetting(this.db, "sim_timeout_next", "0") === "1";
      const timeoutOutcome =
        getSetting(this.db, "sim_timeout_outcome", "Success") === "Failed"
          ? "Failed"
          : "Success";

      if (shouldTimeout) {
        setSetting(this.db, "sim_timeout_next", "0");
        this.db
          .prepare(
            `UPDATE simulated_fiber_payments
             SET status = 'Inflight',
                 resolved_status = ?,
                 failed_error = ?
             WHERE payment_hash = ?`,
          )
          .run(
            timeoutOutcome,
            timeoutOutcome === "Failed" ? "Simulated downstream channel error" : null,
            params.paymentHash,
          );
        return {
          outcome: "UNCERTAIN",
          paymentHash: params.paymentHash,
          reason:
            "Simulated network timeout after dispatch. Payment may have succeeded or failed — reconcile status before retrying.",
        };
      }

      this.db
        .prepare(
          `UPDATE simulated_fiber_payments SET status = 'Success', resolved_status = 'Success' WHERE payment_hash = ?`,
        )
        .run(params.paymentHash);

      return {
        outcome: "SUCCEEDED",
        paymentHash: simRow.payment_hash,
        paymentPreimage: simRow.payment_preimage,
        feeShannons: simRow.fee_shannons,
      };
    });
  }

  async reconcilePayment(params: {
    paymentHash: string;
  }): Promise<PaymentReconcileResult> {
    return withImmediateTransaction(this.db, () => {
      const simRow = this.db
        .prepare(
          `SELECT payment_hash, payment_preimage, amount_shannons, status, resolved_status, fee_shannons, failed_error
           FROM simulated_fiber_payments
           WHERE payment_hash = ?`,
        )
        .get(params.paymentHash) as
        | {
            payment_hash: string;
            payment_preimage: string;
            amount_shannons: string;
            status: string;
            resolved_status: string;
            fee_shannons: string;
            failed_error: string | null;
          }
        | undefined;

      if (!simRow) {
        return {
          outcome: "FAILED",
          code: "PAYMENT_NOT_FOUND",
          reason: "Simulated payment hash not found in local simulated store.",
        };
      }

      const finalStatus =
        simRow.status === "Success" || simRow.status === "Failed"
          ? simRow.status
          : simRow.resolved_status;

      if (finalStatus === "Success") {
        this.db
          .prepare(
            `UPDATE simulated_fiber_payments SET status = 'Success' WHERE payment_hash = ?`,
          )
          .run(params.paymentHash);
        return {
          outcome: "SUCCEEDED",
          paymentHash: simRow.payment_hash,
          paymentPreimage: simRow.payment_preimage,
          feeShannons: simRow.fee_shannons,
        };
      }

      // Refund simulated balance if transitioning from Inflight to Failed
      if (simRow.status === "Inflight") {
        const balance = BigInt(getSetting(this.db, "sim_balance_shannons", "0"));
        setSetting(
          this.db,
          "sim_balance_shannons",
          (balance + BigInt(simRow.amount_shannons)).toString(),
        );
      }

      this.db
        .prepare(
          `UPDATE simulated_fiber_payments SET status = 'Failed' WHERE payment_hash = ?`,
        )
        .run(params.paymentHash);

      return {
        outcome: "FAILED",
        code: "FIBER_PAYMENT_FAILED",
        reason: simRow.failed_error || "Simulated payment settled as Failed during reconciliation.",
      };
    });
  }
}

export interface FiberTestnetRailOptions {
  forwarderRpcUrl: string;
  carrierRpcUrl?: string | null;
  rpcTimeoutMs?: number;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
}

export class FiberTestnetPaymentRail implements PaymentRail {
  readonly mode: PaymentMode = "FIBER_TESTNET";
  readonly assetLabel = TESTNET_ASSET_LABEL;
  private readonly forwarder: FiberRpcClient;
  private readonly carrier: FiberRpcClient | null;
  private readonly pollIntervalMs: number;
  private readonly pollTimeoutMs: number;

  constructor(private readonly opts: FiberTestnetRailOptions) {
    this.forwarder = new FiberRpcClient(opts.forwarderRpcUrl, {
      timeoutMs: opts.rpcTimeoutMs ?? 15_000,
    });
    this.carrier =
      opts.carrierRpcUrl && opts.carrierRpcUrl.trim().length > 0
        ? new FiberRpcClient(opts.carrierRpcUrl.trim(), {
            timeoutMs: opts.rpcTimeoutMs ?? 15_000,
          })
        : null;
    this.pollIntervalMs = opts.pollIntervalMs ?? 500;
    this.pollTimeoutMs = opts.pollTimeoutMs ?? 20_000;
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
      let channelCount = Number(parseHexBigInt(info.channel_count));
      if (verifiedTestnet) {
        try {
          const chRes = await client.listChannels({ include_closed: false });
          channelCount = chRes.channels.length;
          for (const ch of chRes.channels) {
            if (isChannelReady(ch) && ch.enabled !== false) {
              readyChannelCount += 1;
              readyLocalBalanceShannons += parseHexBigInt(ch.local_balance);
            }
          }
        } catch (err) {
          netError = err instanceof Error ? err.message : String(err);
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
        readyLocalBalanceCkb: formatShannonsAsCkb(readyLocalBalanceShannons.toString()),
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
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async getStatus(): Promise<RailStatusDTO> {
    const forwarderNode = await this.inspectNode(this.forwarder);
    const carrierNode = this.carrier ? await this.inspectNode(this.carrier) : null;
    const healthy =
      forwarderNode.reachable &&
      forwarderNode.verifiedTestnet &&
      (!carrierNode || (carrierNode.reachable && carrierNode.verifiedTestnet));

    const error = !forwarderNode.reachable
      ? `Forwarder Fiber node unreachable at ${forwarderNode.rpcUrl}: ${forwarderNode.error}`
      : !forwarderNode.verifiedTestnet
        ? forwarderNode.error
        : carrierNode && (!carrierNode.reachable || !carrierNode.verifiedTestnet)
          ? `Carrier Fiber node issue at ${carrierNode.rpcUrl}: ${carrierNode.error}`
          : null;

    return {
      mode: "FIBER_TESTNET",
      healthy,
      assetLabel: this.assetLabel,
      forwarderNode,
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
    if (err instanceof FiberRpcNetworkError || err instanceof FiberRpcTimeoutError) {
      return { code: "FIBER_TESTNET_UNAVAILABLE", reason: err.message };
    }
    return {
      code: "INVALID_INVOICE",
      reason: err instanceof Error ? err.message : String(err),
    };
  }

  async prepareInvoice(params: {
    amountShannons: bigint;
    providedInvoice?: string | null;
  }): Promise<PrepareInvoiceResult | PrepareInvoiceFailure> {
    try {
      const fInfo = await this.forwarder.nodeInfo();
      assertTestnetNode(fInfo);

      let invoiceAddress = params.providedInvoice?.trim() || "";
      if (!invoiceAddress) {
        if (!this.carrier) {
          return {
            ok: false,
            code: "CARRIER_INVOICE_REQUIRED",
            reason:
              "Provide a Fiber testnet (fibt...) invoice from the carrier or configure FIBER_CARRIER_RPC_URL.",
          };
        }
        const cInfo = await this.carrier.nodeInfo();
        assertTestnetNode(cInfo);

        // Privacy rule: empty description so no commercial info leaks into Fiber invoice data.
        const created = await this.carrier.newInvoice({
          amountShannons: params.amountShannons,
          currency: "Fibt",
          expirySeconds: 3600,
        });
        invoiceAddress = created.invoice_address;
      }

      const parsed = await this.forwarder.parseInvoice(invoiceAddress);
      const validated = assertTestnetInvoice(parsed, params.amountShannons);

      return {
        ok: true,
        invoiceAddress,
        paymentHash: validated.paymentHash,
      };
    } catch (err) {
      const mapped = this.mapError(err);
      return { ok: false, code: mapped.code, reason: mapped.reason };
    }
  }

  async checkLiquidity(params: {
    amountShannons: bigint;
    invoiceAddress: string;
  }): Promise<LiquidityCheckResult> {
    try {
      const info = await this.forwarder.nodeInfo();
      assertTestnetNode(info);

      const { channels } = await this.forwarder.listChannels({
        include_closed: false,
      });
      const readyChannels = channels.filter(
        (ch) => isChannelReady(ch) && ch.enabled !== false,
      );
      const totalReadyLocal = readyChannels.reduce(
        (sum, ch) => sum + parseHexBigInt(ch.local_balance),
        0n,
      );

      if (readyChannels.length === 0 || totalReadyLocal < params.amountShannons) {
        return {
          ok: false,
          availableShannons: totalReadyLocal,
          code: "INSUFFICIENT_FUNDS",
          reason: `Insufficient Fiber testnet channel liquidity: need ${formatShannonsAsCkb(params.amountShannons.toString())} Test CKB, have ${formatShannonsAsCkb(totalReadyLocal.toString())} Test CKB across ${readyChannels.length} ready channel(s).`,
        };
      }

      // Optional dry_run route check via Fiber RPC to verify path & liquidity before dispatch
      try {
        await this.forwarder.sendPayment({
          invoice: params.invoiceAddress,
          dryRun: true,
        });
      } catch (err) {
        if (err instanceof FiberRpcError) {
          const msg = err.message;
          if (/insufficient|balance|path|route|liquidity/i.test(msg)) {
            return {
              ok: false,
              availableShannons: totalReadyLocal,
              code: "INSUFFICIENT_FUNDS",
              reason: `Fiber dry-run could not route payment: ${msg}`,
            };
          }
          return {
            ok: false,
            availableShannons: totalReadyLocal,
            code: "FIBER_TESTNET_UNAVAILABLE",
            reason: `Fiber dry-run failed: ${msg}`,
          };
        }
        throw err;
      }

      return {
        ok: true,
        availableShannons: totalReadyLocal,
      };
    } catch (err) {
      const mapped = this.mapError(err);
      return {
        ok: false,
        availableShannons: 0n,
        code:
          mapped.code === "INVALID_INVOICE"
            ? "FIBER_TESTNET_UNAVAILABLE"
            : mapped.code,
        reason: mapped.reason,
      };
    }
  }

  async executePayment(params: {
    invoiceAddress: string;
    paymentHash: string;
    amountShannons: bigint;
  }): Promise<PaymentExecutionResult> {
    let initial;
    try {
      initial = await this.forwarder.sendPayment({
        invoice: params.invoiceAddress,
        timeoutSeconds: 30,
      });
    } catch (err) {
      if (err instanceof FiberRpcTimeoutError || err instanceof FiberRpcNetworkError) {
        return {
          outcome: "UNCERTAIN",
          paymentHash: params.paymentHash,
          reason: `Uncertain Fiber RPC outcome after send_payment dispatch (${err.message}). Do NOT retry blindly — reconcile via get_payment first.`,
        };
      }
      if (err instanceof FiberRpcError) {
        return {
          outcome: "FAILED",
          code: "FIBER_PAYMENT_FAILED",
          reason: err.message,
        };
      }
      return {
        outcome: "UNCERTAIN",
        paymentHash: params.paymentHash,
        reason: `Unexpected error during send_payment: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    if (initial.status === "Success") {
      return {
        outcome: "SUCCEEDED",
        paymentHash: initial.payment_hash,
        paymentPreimage: initial.payment_preimage ?? "",
        feeShannons: parseHexBigInt(initial.fee).toString(),
      };
    }
    if (initial.status === "Failed") {
      return {
        outcome: "FAILED",
        code: "FIBER_PAYMENT_FAILED",
        reason: initial.failed_error || "Fiber testnet payment failed.",
      };
    }

    const deadline = Date.now() + this.pollTimeoutMs;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
      try {
        const res = await this.forwarder.getPayment(params.paymentHash);
        if (res.status === "Success") {
          return {
            outcome: "SUCCEEDED",
            paymentHash: res.payment_hash,
            paymentPreimage: res.payment_preimage ?? "",
            feeShannons: parseHexBigInt(res.fee).toString(),
          };
        }
        if (res.status === "Failed") {
          return {
            outcome: "FAILED",
            code: "FIBER_PAYMENT_FAILED",
            reason: res.failed_error || "Fiber testnet payment failed.",
          };
        }
      } catch (err) {
        if (err instanceof FiberRpcTimeoutError || err instanceof FiberRpcNetworkError) {
          return {
            outcome: "UNCERTAIN",
            paymentHash: params.paymentHash,
            reason: `Lost contact with Fiber node while polling payment status (${err.message}). Reconcile before retrying.`,
          };
        }
      }
    }

    return {
      outcome: "UNCERTAIN",
      paymentHash: params.paymentHash,
      reason: `Payment remained Inflight past ${this.pollTimeoutMs}ms polling window. Reconcile via get_payment before taking further action.`,
    };
  }

  async reconcilePayment(params: {
    paymentHash: string;
  }): Promise<PaymentReconcileResult> {
    try {
      const info = await this.forwarder.nodeInfo();
      assertTestnetNode(info);
      const res = await this.forwarder.getPayment(params.paymentHash);
      if (res.status === "Success") {
        return {
          outcome: "SUCCEEDED",
          paymentHash: res.payment_hash,
          paymentPreimage: res.payment_preimage ?? "",
          feeShannons: parseHexBigInt(res.fee).toString(),
        };
      }
      if (res.status === "Failed") {
        return {
          outcome: "FAILED",
          code: "FIBER_PAYMENT_FAILED",
          reason: res.failed_error || "Fiber node confirmed payment Failed.",
        };
      }
      return {
        outcome: "UNCERTAIN",
        paymentHash: params.paymentHash,
        reason: `Fiber node still reports payment status '${res.status}'. Try reconciling again shortly.`,
      };
    } catch (err) {
      return {
        outcome: "UNCERTAIN",
        paymentHash: params.paymentHash,
        reason: `Could not reconcile payment against Fiber testnet node: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}
