import {
  getRuntime,
  handleRouteError,
  readJsonBody,
} from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await context.params;
    const { service } = getRuntime();
    const body = await readJsonBody(request);
    const shipment = service.registerInvoice(
      String(id),
      {
        invoiceNumber: String(body.invoiceNumber ?? ""),
        carrierName: String(body.carrierName ?? ""),
        orderReference: String(body.orderReference ?? ""),
        amountCents: Number(body.amountCents),
        currency: String(body.currency ?? "EUR"),
        fiberPaymentRequest: body.fiberPaymentRequest
          ? String(body.fiberPaymentRequest)
          : null,
      },
      body.actor ? String(body.actor) : "accounts-payable",
    );
    return Response.json({ shipment });
  } catch (err) {
    return handleRouteError(err);
  }
}
