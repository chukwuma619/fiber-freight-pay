import {
  getRuntime,
  handleRouteError,
  readJsonBody,
} from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    const { service } = getRuntime();
    const body = await readJsonBody(request);
    const amountCkb = Number(body.amountCkb ?? 50);
    service.topUpSimulatedBalance(amountCkb);
    return Response.json(await service.getAppConfig());
  } catch (err) {
    return handleRouteError(err);
  }
}
