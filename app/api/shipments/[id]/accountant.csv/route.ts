import { buildAccountantCsv } from "@/server/csv";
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
    const csv = buildAccountantCsv([shipment]);
    const safeRef = shipment.reference.replace(/[^A-Za-z0-9_-]/g, "_");
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="accountant-${safeRef}.csv"`,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
