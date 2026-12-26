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
    const result = await service.recordDeliveryProof(
      String(id),
      {
        cmrNumber: String(body.cmrNumber ?? ""),
        deliveredAt: String(body.deliveredAt ?? new Date().toISOString()),
        signedBy: String(body.signedBy ?? ""),
        documentHash: body.documentHash ? String(body.documentHash) : null,
        notes: body.notes ? String(body.notes) : null,
      },
      body.actor ? String(body.actor) : "warehouse",
    );
    return Response.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
