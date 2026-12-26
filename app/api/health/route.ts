import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const { service } = getRuntime();
  return Response.json({ ok: true, mode: service.getPaymentMode() });
}
