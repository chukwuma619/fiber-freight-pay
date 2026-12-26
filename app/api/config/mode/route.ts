import {
  getRuntime,
  handleRouteError,
  readJsonBody,
} from "@/server/runtime";
import type { PaymentMode } from "@/shared/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    const { service } = getRuntime();
    const body = await readJsonBody(request);
    const mode = String(body.mode ?? "") as PaymentMode;
    service.setPaymentMode(mode);
    const cfg = await service.getAppConfig();
    return Response.json(cfg);
  } catch (err) {
    return handleRouteError(err);
  }
}
