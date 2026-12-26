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
    const paymentId = body.paymentId ? String(body.paymentId) : undefined;
    const actor = body.actor ? String(body.actor) : "operations";
    const result = await service.reconcilePayment(String(id), paymentId, actor);
    return Response.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
