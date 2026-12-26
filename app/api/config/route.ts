import { getRuntime, handleRouteError } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    const { service } = getRuntime();
    const cfg = await service.getAppConfig();
    return Response.json(cfg);
  } catch (err) {
    return handleRouteError(err);
  }
}
