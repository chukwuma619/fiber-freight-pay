import type { WorkerStatusDTO } from "@fiber-freight/shared";
import type { FreightPaymentService } from "./service.js";

export interface FiberRelayWorkerOptions {
  pollIntervalMs?: number;
}

export class FiberRelayWorker {
  private readonly pollIntervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private inFlight = false;
  private tickCount = 0;
  private lastTickAt: string | null = null;
  private lastFiberHealthy: boolean | null = null;
  private autoReconciledCount = 0;
  private lastError: string | null = null;

  constructor(
    private readonly service: FreightPaymentService,
    opts: FiberRelayWorkerOptions = {},
  ) {
    this.pollIntervalMs =
      opts.pollIntervalMs && opts.pollIntervalMs > 0
        ? opts.pollIntervalMs
        : 5_000;
  }

  async runTick(): Promise<void> {
    if (this.inFlight) return;
    this.inFlight = true;
    try {
      const cfg = await this.service.getAppConfig();
      this.lastFiberHealthy = cfg.railStatus.healthy;

      const shipments = this.service.listShipments();
      for (const shipment of shipments) {
        if (
          (shipment.status !== "AWAITING_PAYMENT" &&
            shipment.status !== "PAYMENT_UNCERTAIN") ||
          !shipment.latestPayment
        ) {
          continue;
        }
        const previousStatus = shipment.status;
        const res = await this.service.reconcilePayment(
          shipment.id,
          shipment.latestPayment.id,
          "worker-reconciler",
        );
        if (res.shipment && res.shipment.status !== previousStatus) {
          this.autoReconciledCount += 1;
        }
      }

      this.tickCount += 1;
      this.lastTickAt = new Date().toISOString();
      this.lastError = null;
    } catch (err) {
      this.tickCount += 1;
      this.lastTickAt = new Date().toISOString();
      this.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      this.inFlight = false;
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.runTick();
    this.timer = setInterval(() => {
      void this.runTick();
    }, this.pollIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.running = false;
  }

  getStatus(): WorkerStatusDTO {
    return {
      running: this.running,
      pollIntervalMs: this.pollIntervalMs,
      tickCount: this.tickCount,
      lastTickAt: this.lastTickAt,
      lastFiberHealthy: this.lastFiberHealthy,
      autoReconciledCount: this.autoReconciledCount,
      lastError: this.lastError,
    };
  }
}
