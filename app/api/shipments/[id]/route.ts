import { getRuntime, handleRouteError } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await context.params;
    const { service } = getRuntime();
    const shipment = service.getShipment(String(id));
    if (!shipment) {
      return Response.json({ error: "Shipment not found." }, { status: 404 });
    }
    return Response.json({ shipment });
  } catch (err) {
    return handleRouteError(err);
  }
}
