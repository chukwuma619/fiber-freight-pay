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
    const enabled = Boolean(body.enabled);
    const outcome = body.outcome === "Failed" ? "Failed" : "Success";
    service.setSimulatedTimeout(enabled, outcome);
    return Response.json(await service.getAppConfig());
  } catch (err) {
    return handleRouteError(err);
  }
}
