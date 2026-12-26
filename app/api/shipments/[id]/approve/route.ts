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
    const actor = body.actor ? String(body.actor) : "finance-director";
    const result = await service.approveInvoice(String(id), actor);
    return Response.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
