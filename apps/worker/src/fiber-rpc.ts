import {
  CKB_MAINNET_CHAIN_HASH,
  CKB_TESTNET_CHAIN_HASH,
} from "@fiber-freight/shared";

/**
 * Verified against nervosnetwork/fiber v0.10.1 / v0.11.0-rc3 JSON-RPC 2.0 API
 * (crates/fiber-json-types/src/{channel,invoice,payment,info}.rs).
 *
 * All u64 and u128 integers in Fiber JSON-RPC MUST be 0x-prefixed hex strings.
 */

export type FiberCurrency = "Fibb" | "Fibt" | "Fibd";
export type FiberPaymentStatus = "Created" | "Inflight" | "Success" | "Failed";
export type FiberInvoiceStatus = "Open" | "Cancelled" | "Expired" | "Received" | "Paid";

export interface FiberScript {
  code_hash: string;
  hash_type: string;
  args: string;
}

export interface FiberNodeInfo {
  version: string;
  commit_hash?: string;
  pubkey: string;
  node_name?: string | null;
  features?: string[];
  addresses?: string[];
  chain_hash: string;
  channel_count: string;
  pending_channel_count?: string;
  peers_count: string;
  default_funding_lock_script?: FiberScript;
}

export interface FiberChannelState {
  state_name: string;
  state_flags?: string | null;
}

export interface FiberChannel {
  channel_id: string;
  is_public: boolean;
  is_acceptor: boolean;
  is_one_way?: boolean;
  channel_outpoint?: string | null;
  pubkey: string;
  funding_udt_type_script?: unknown | null;
  state: FiberChannelState;
  local_balance: string;
  offered_tlc_balance?: string;
  remote_balance: string;
  received_tlc_balance?: string;
  enabled: boolean;
}

export interface FiberCkbInvoice {
  currency: FiberCurrency;
  amount: string | null;
  signature?: string | null;
  data: {
    timestamp: string;
    payment_hash: string;
    attrs: Array<Record<string, unknown>>;
  };
}

export interface FiberNewInvoiceResult {
  invoice_address: string;
  invoice: FiberCkbInvoice;
}

export interface FiberParseInvoiceResult {
  invoice: FiberCkbInvoice;
}

export interface FiberGetInvoiceResult {
  invoice_address: string;
  invoice: FiberCkbInvoice;
  status: FiberInvoiceStatus;
}

export interface FiberPaymentResult {
  payment_hash: string;
  payment_preimage: string | null;
  status: FiberPaymentStatus;
  created_at: string;
  last_updated_at: string;
  failed_error: string | null;
  fee: string;
}

export interface FiberListPaymentsResult {
  payments: FiberPaymentResult[];
  last_cursor: string | null;
}

export class FiberRpcError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly rpcMethod?: string,
  ) {
    super(message);
    this.name = "FiberRpcError";
  }
}

export class FiberRpcTimeoutError extends Error {
  constructor(
    message: string,
    readonly rpcMethod: string,
  ) {
    super(message);
    this.name = "FiberRpcTimeoutError";
  }
}

export class FiberRpcNetworkError extends Error {
  constructor(
    message: string,
    readonly rpcMethod: string,
  ) {
    super(message);
    this.name = "FiberRpcNetworkError";
  }
}

export class MainnetForbiddenError extends Error {
  constructor(
    message = "Mainnet Fiber node or invoice detected and rejected. Only CKB testnet (pudge) is allowed.",
  ) {
    super(message);
    this.name = "MainnetForbiddenError";
  }
}

export class WrongNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WrongNetworkError";
  }
}

export function toHexU64(n: number | bigint): string {
  const val = typeof n === "bigint" ? n : BigInt(Math.floor(n));
  if (val < 0n) throw new Error(`Expected non-negative u64, got ${val}`);
  return `0x${val.toString(16)}`;
}

export function toHexU128(n: bigint): string {
  if (n < 0n) throw new Error(`Expected non-negative u128, got ${n}`);
  return `0x${n.toString(16)}`;
}

export function parseHexBigInt(hex: string | null | undefined): bigint {
  if (!hex || typeof hex !== "string") return 0n;
  const trimmed = hex.trim();
  if (trimmed.length === 0) return 0n;
  if (trimmed.startsWith("0x") || trimmed.startsWith("0X")) {
    return BigInt(trimmed);
  }
  return BigInt(trimmed);
}

export function isChannelReady(channel: FiberChannel): boolean {
  const name = channel.state?.state_name ?? "";
  return name === "ChannelReady" || name === "CHANNEL_READY";
}

export function assertTestnetNode(info: FiberNodeInfo): void {
  const hash = (info.chain_hash ?? "").toLowerCase();
  if (hash === CKB_MAINNET_CHAIN_HASH) {
    throw new MainnetForbiddenError(
      `Refusing to use Fiber node on CKB mainnet (chain_hash=${info.chain_hash}). Only CKB testnet (pudge) is allowed.`,
    );
  }
  if (hash !== CKB_TESTNET_CHAIN_HASH) {
    throw new WrongNetworkError(
      `Expected CKB testnet chain_hash ${CKB_TESTNET_CHAIN_HASH}, got ${info.chain_hash}.`,
    );
  }
}

export function assertTestnetInvoice(
  parsed: FiberParseInvoiceResult,
  expectedAmountShannons: bigint,
): { paymentHash: string; amountShannons: bigint } {
  const currency = parsed.invoice.currency;
  if (currency === "Fibb") {
    throw new MainnetForbiddenError(
      "Refusing to pay mainnet Fiber invoice (currency=Fibb). Only testnet (Fibt) invoices are allowed.",
    );
  }
  if (currency !== "Fibt") {
    throw new WrongNetworkError(
      `Expected testnet Fiber invoice (currency=Fibt), got ${currency}.`,
    );
  }
  if (parsed.invoice.amount === null || parsed.invoice.amount === undefined) {
    throw new Error("Fiber invoice must specify an exact amount.");
  }
  const amountShannons = parseHexBigInt(parsed.invoice.amount);
  if (amountShannons !== expectedAmountShannons) {
    throw new Error(
      `Fiber invoice amount mismatch: expected ${expectedAmountShannons.toString()} shannons, got ${amountShannons.toString()} shannons.`,
    );
  }
  return {
    paymentHash: parsed.invoice.data.payment_hash,
    amountShannons,
  };
}

export interface FiberRpcClientOptions {
  timeoutMs?: number;
}

export class FiberRpcClient {
  private nextId = 1;
  private readonly timeoutMs: number;

  constructor(
    readonly rpcUrl: string,
    opts: FiberRpcClientOptions = {},
  ) {
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  async call<T>(
    method: string,
    params: unknown[] = [],
    overrideTimeoutMs?: number,
  ): Promise<T> {
    const controller = new AbortController();
    const timeout = overrideTimeoutMs ?? this.timeoutMs;
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(this.rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: this.nextId++,
          jsonrpc: "2.0",
          method,
          params,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new FiberRpcError(
          `Fiber RPC HTTP ${response.status} calling ${method}`,
          response.status,
          method,
        );
      }
      const payload = (await response.json()) as {
        jsonrpc?: string;
        id?: number;
        result?: T;
        error?: { code: number; message: string };
      };
      if (payload.error) {
        throw new FiberRpcError(
          payload.error.message,
          payload.error.code,
          method,
        );
      }
      if (payload.result === undefined) {
        throw new FiberRpcError(
          `Fiber RPC returned no result for ${method}`,
          undefined,
          method,
        );
      }
      return payload.result;
    } catch (err) {
      if (
        err instanceof FiberRpcError ||
        err instanceof FiberRpcTimeoutError ||
        err instanceof FiberRpcNetworkError
      ) {
        throw err;
      }
      if (err instanceof Error && err.name === "AbortError") {
        throw new FiberRpcTimeoutError(
          `Fiber RPC timeout after ${timeout}ms calling ${method}`,
          method,
        );
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new FiberRpcNetworkError(
        `Fiber RPC connection failed (${this.rpcUrl}, ${method}): ${message}`,
        method,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  nodeInfo(): Promise<FiberNodeInfo> {
    return this.call<FiberNodeInfo>("node_info", []);
  }

  listChannels(params: { pubkey?: string; include_closed?: boolean } = {}): Promise<{
    channels: FiberChannel[];
  }> {
    return this.call<{ channels: FiberChannel[] }>("list_channels", [params]);
  }

  /**
   * Privacy invariant: description is always forced to empty string so no commercial
   * names, routes, invoice numbers, CMR numbers, or EUR amounts enter Fiber invoice data.
   */
  newInvoice(params: {
    amountShannons: bigint;
    currency: "Fibt";
    expirySeconds?: number;
  }): Promise<FiberNewInvoiceResult> {
    if (params.currency !== "Fibt") {
      throw new MainnetForbiddenError("Only testnet (Fibt) invoices may be generated.");
    }
    return this.call<FiberNewInvoiceResult>("new_invoice", [
      {
        amount: toHexU128(params.amountShannons),
        currency: "Fibt",
        description: "",
        expiry: toHexU64(params.expirySeconds ?? 3600),
      },
    ]);
  }

  parseInvoice(invoice: string): Promise<FiberParseInvoiceResult> {
    return this.call<FiberParseInvoiceResult>("parse_invoice", [{ invoice }]);
  }

  getInvoice(paymentHash: string): Promise<FiberGetInvoiceResult> {
    return this.call<FiberGetInvoiceResult>("get_invoice", [
      { payment_hash: paymentHash },
    ]);
  }

  /**
   * Privacy invariant: never sends custom_records containing commercial data.
   */
  sendPayment(params: {
    invoice: string;
    timeoutSeconds?: number;
    maxFeeAmountShannons?: bigint;
    dryRun?: boolean;
  }): Promise<FiberPaymentResult> {
    const body: Record<string, unknown> = {
      invoice: params.invoice,
      timeout: toHexU64(params.timeoutSeconds ?? 30),
    };
    if (params.maxFeeAmountShannons !== undefined) {
      body.max_fee_amount = toHexU128(params.maxFeeAmountShannons);
    }
    if (params.dryRun) {
      body.dry_run = true;
    }
    return this.call<FiberPaymentResult>("send_payment", [body]);
  }

  getPayment(paymentHash: string): Promise<FiberPaymentResult> {
    return this.call<FiberPaymentResult>("get_payment", [
      { payment_hash: paymentHash },
    ]);
  }

  listPayments(params: { status?: FiberPaymentStatus; limit?: number } = {}): Promise<FiberListPaymentsResult> {
    return this.call<FiberListPaymentsResult>("list_payments", [params]);
  }

  connectPeer(
    paramsOrAddress:
      | { address: string; pubkey?: string; save?: boolean }
      | string,
    legacySave = true,
  ): Promise<unknown> {
    if (typeof paramsOrAddress === "string") {
      return this.call("connect_peer", [
        { address: paramsOrAddress, save: legacySave },
      ]);
    }
    const body: Record<string, unknown> = {
      address: paramsOrAddress.address,
      save: paramsOrAddress.save ?? true,
    };
    if (paramsOrAddress.pubkey) {
      body.pubkey = paramsOrAddress.pubkey;
    }
    return this.call("connect_peer", [body]);
  }

  listPeers(): Promise<{ peers: Array<Record<string, unknown>> }> {
    return this.call<{ peers: Array<Record<string, unknown>> }>("list_peers", []);
  }

  shutdownChannel(params: {
    channelId: string;
    closeScript?: FiberScript;
    feeRateShannonsPerKb?: bigint;
    force?: boolean;
  }): Promise<unknown> {
    const body: Record<string, unknown> = {
      channel_id: params.channelId,
      force: params.force ?? false,
    };
    if (params.closeScript) {
      body.close_script = params.closeScript;
    }
    if (!params.force || params.feeRateShannonsPerKb !== undefined) {
      body.fee_rate = toHexU64(params.feeRateShannonsPerKb ?? 1000n);
    }
    return this.call("shutdown_channel", [body]);
  }

  openChannel(params: {
    pubkey: string;
    fundingAmountShannons: bigint;
    public?: boolean;
  }): Promise<{ temporary_channel_id: string }> {
    return this.call<{ temporary_channel_id: string }>("open_channel", [
      {
        pubkey: params.pubkey,
        funding_amount: toHexU128(params.fundingAmountShannons),
        public: params.public ?? true,
      },
    ]);
  }
}
