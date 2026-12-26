export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

async function proxyToWorker(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const { path } = await context.params;
  const workerBase = (
    process.env.WORKER_URL ?? "http://127.0.0.1:4000"
  ).replace(/\/+$/, "");

  const incomingUrl = new URL(request.url);
  const targetUrl = `${workerBase}/api/${path.map(encodeURIComponent).join("/")}${incomingUrl.search}`;

  const headers = new Headers();
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  const accept = request.headers.get("accept");
  if (accept) headers.set("accept", accept);

  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const body = hasBody ? await request.arrayBuffer() : undefined;

  try {
    const upstream = await fetch(targetUrl, {
      method,
      headers,
      body: hasBody && body && body.byteLength > 0 ? body : undefined,
      cache: "no-store",
    });

    const responseHeaders = new Headers();
    const resContentType = upstream.headers.get("content-type");
    if (resContentType) responseHeaders.set("content-type", resContentType);
    const resDisposition = upstream.headers.get("content-disposition");
    if (resDisposition) {
      responseHeaders.set("content-disposition", resDisposition);
    }

    const resBody = await upstream.arrayBuffer();
    return new Response(resBody, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json(
      { error: `Worker backend unavailable at ${workerBase}: ${message}` },
      { status: 502 },
    );
  }
}

export const GET = proxyToWorker;
export const POST = proxyToWorker;
export const PUT = proxyToWorker;
export const PATCH = proxyToWorker;
export const DELETE = proxyToWorker;
