import type {
  AppConfigDTO,
  CreateShipmentInput,
  PaymentAttemptResult,
  PaymentMode,
  RecordPodInput,
  RegisterInvoiceInput,
  ShipmentDTO,
} from "@fiber-freight/shared";

async function parseJson<T>(res: Response): Promise<T> {
  const data = (await res.json()) as T & { error?: string; message?: string };
  if (!res.ok) {
    throw new Error(data.error || data.message || `HTTP ${res.status}`);
  }
  return data;
}

export async function fetchConfig(): Promise<AppConfigDTO> {
  return parseJson<AppConfigDTO>(await fetch("/api/config"));
}

export async function switchMode(mode: PaymentMode): Promise<AppConfigDTO> {
  return parseJson<AppConfigDTO>(
    await fetch("/api/config/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode }),
    }),
  );
}

export async function topUpSimBalance(amountCkb: number): Promise<AppConfigDTO> {
  return parseJson<AppConfigDTO>(
    await fetch("/api/sim/topup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amountCkb }),
    }),
  );
}

export async function setSimBalance(balanceCkb: number): Promise<AppConfigDTO> {
  return parseJson<AppConfigDTO>(
    await fetch("/api/sim/balance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ balanceCkb }),
    }),
  );
}

export async function setSimTimeout(
  enabled: boolean,
  outcome: "Success" | "Failed" = "Success",
): Promise<AppConfigDTO> {
  return parseJson<AppConfigDTO>(
    await fetch("/api/sim/timeout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled, outcome }),
    }),
  );
}

export async function fetchShipments(): Promise<ShipmentDTO[]> {
  const data = await parseJson<{ shipments: ShipmentDTO[] }>(
    await fetch("/api/shipments"),
  );
  return data.shipments;
}

export async function createShipment(
  input: CreateShipmentInput,
): Promise<ShipmentDTO> {
  const data = await parseJson<{ shipment: ShipmentDTO }>(
    await fetch("/api/shipments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
  return data.shipment;
}

export async function recordPod(
  shipmentId: string,
  input: RecordPodInput,
): Promise<{ shipment: ShipmentDTO; paymentAttempt: PaymentAttemptResult | null }> {
  return parseJson(
    await fetch(`/api/shipments/${encodeURIComponent(shipmentId)}/pod`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
}

export async function registerInvoice(
  shipmentId: string,
  input: RegisterInvoiceInput,
): Promise<ShipmentDTO> {
  const data = await parseJson<{ shipment: ShipmentDTO }>(
    await fetch(`/api/shipments/${encodeURIComponent(shipmentId)}/invoice`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
  return data.shipment;
}

export async function approveInvoice(
  shipmentId: string,
): Promise<{ shipment: ShipmentDTO; paymentAttempt: PaymentAttemptResult | null }> {
  return parseJson(
    await fetch(`/api/shipments/${encodeURIComponent(shipmentId)}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actor: "finance-director" }),
    }),
  );
}

export async function raiseDispute(
  shipmentId: string,
  reason: string,
): Promise<ShipmentDTO> {
  const data = await parseJson<{ shipment: ShipmentDTO }>(
    await fetch(`/api/shipments/${encodeURIComponent(shipmentId)}/dispute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    }),
  );
  return data.shipment;
}

export async function resolveDispute(
  shipmentId: string,
  note: string,
): Promise<ShipmentDTO> {
  const data = await parseJson<{ shipment: ShipmentDTO }>(
    await fetch(`/api/shipments/${encodeURIComponent(shipmentId)}/dispute/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note }),
    }),
  );
  return data.shipment;
}

export async function triggerPayment(
  shipmentId: string,
): Promise<PaymentAttemptResult> {
  const res = await fetch(`/api/shipments/${encodeURIComponent(shipmentId)}/pay`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ actor: "operations" }),
  });
  const data = (await res.json()) as Partial<PaymentAttemptResult> & {
    error?: string;
    message?: string;
  };
  if (!("code" in data) || !data.code) {
    throw new Error(data.error || data.message || `HTTP ${res.status}`);
  }
  return data as PaymentAttemptResult;
}

export async function reconcilePayment(
  shipmentId: string,
  paymentId?: string,
): Promise<PaymentAttemptResult> {
  const res = await fetch(
    `/api/shipments/${encodeURIComponent(shipmentId)}/reconcile`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentId }),
    },
  );
  return parseJson<PaymentAttemptResult>(res);
}
