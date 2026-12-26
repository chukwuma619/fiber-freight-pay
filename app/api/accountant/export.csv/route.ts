import { buildAccountantCsv } from "@/server/csv";
import { getRuntime, handleRouteError } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    const { service } = getRuntime();
    const shipments = service.listShipments();
    const csv = buildAccountantCsv(shipments);
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="fiber-freight-accountant-export.csv"`,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
