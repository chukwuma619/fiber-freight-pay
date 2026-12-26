import {
  getRuntime,
  handleRouteError,
  readJsonBody,
} from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    const { service } = getRuntime();
    return Response.json({ shipments: service.listShipments() });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const { service } = getRuntime();
    const body = await readJsonBody(request);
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
    return Response.json({ shipment }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
