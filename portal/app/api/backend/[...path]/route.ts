import { NextRequest, NextResponse } from "next/server";

const backendBase = (process.env.BACKEND_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
const apiPrefix = (process.env.BACKEND_API_PREFIX ?? "/api/staff").replace(/\/+$/, "");

async function proxy(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const { path } = await context.params;
  const search = request.nextUrl.search;
  const target = `${backendBase}${apiPrefix}/${path.join("/")}${search}`;

  const headers = new Headers();
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);

  // Azure Container Apps Easy Auth injects the signed-in user's Entra access token here.
  const aadToken = request.headers.get("x-ms-token-aad-access-token");
  const authHeader = request.headers.get("authorization");
  if (aadToken) {
    headers.set("authorization", `Bearer ${aadToken}`);
  } else if (authHeader) {
    headers.set("authorization", authHeader);
  }

  // Forward local development stand-in headers (ignored by the backend when ENV != local).
  const localUser = request.headers.get("x-local-user");
  if (localUser) headers.set("x-local-user", localUser);
  const localAdmin = request.headers.get("x-local-admin");
  if (localAdmin) headers.set("x-local-admin", localAdmin);

  const method = request.method;
  const hasBody = method !== "GET" && method !== "HEAD";
  const upstream = await fetch(target, {
    method,
    headers,
    body: hasBody ? await request.arrayBuffer() : undefined,
    cache: "no-store",
  });

  const responseHeaders = new Headers();
  const upstreamType = upstream.headers.get("content-type");
  if (upstreamType) responseHeaders.set("content-type", upstreamType);

  return new NextResponse(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
