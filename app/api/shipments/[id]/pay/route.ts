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
    const actor = body.actor ? String(body.actor) : "operations";
    const result = await service.triggerPayment(String(id), actor);
    const status = result.ok
      ? 200
      : result.code === "DUPLICATE_PAYMENT_PREVENTED"
        ? 409
        : result.code === "UNCERTAIN"
          ? 202
          : result.code === "FIBER_TESTNET_UNAVAILABLE" ||
              result.code === "MAINNET_FORBIDDEN" ||
              result.code === "WRONG_NETWORK"
            ? 503
            : 422;
    return Response.json(result, { status });
  } catch (err) {
    return handleRouteError(err);
  }
}
