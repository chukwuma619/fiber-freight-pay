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
    const reason = String(body.reason ?? "");
    const actor = body.actor ? String(body.actor) : "operations";
    const shipment = service.raiseDispute(String(id), reason, actor);
    return Response.json({ shipment });
  } catch (err) {
    return handleRouteError(err);
  }
}
