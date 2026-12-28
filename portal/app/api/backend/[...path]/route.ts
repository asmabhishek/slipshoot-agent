import { NextRequest, NextResponse } from "next/server";

const backendBase = (process.env.BACKEND_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
const apiPrefix = (process.env.BACKEND_API_PREFIX ?? "/api/staff").replace(/\/+$/, "");
const SESSION_COOKIE = "salesagent_session";
const REQUEST_HEADER = "x-salesagent-request";

/** auth/* goes to the sign-in API; everything else to the staff API. */
function targetFor(path: string[], search: string): string {
  const [first, ...rest] = path;
  const base = first === "auth" ? `${backendBase}/api/auth/${rest.join("/")}` : `${backendBase}${apiPrefix}/${path.join("/")}`;
  return `${base}${search}`;
}

async function proxy(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const { path } = await context.params;
  const headers = new Headers();
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  // Only the session cookie and the anti-forgery header reach the backend.
  const session = request.cookies.get(SESSION_COOKIE)?.value;
  if (session) headers.set("cookie", `${SESSION_COOKIE}=${session}`);
  const marker = request.headers.get(REQUEST_HEADER);
  if (marker) headers.set(REQUEST_HEADER, marker);

  const method = request.method;
  const hasBody = method !== "GET" && method !== "HEAD";
  const upstream = await fetch(targetFor(path, request.nextUrl.search), {
    method,
    headers,
    body: hasBody ? await request.arrayBuffer() : undefined,
    cache: "no-store",
    redirect: "manual",
  });

  const responseHeaders = new Headers({ "cache-control": "no-store" });
  const upstreamType = upstream.headers.get("content-type");
  if (upstreamType) responseHeaders.set("content-type", upstreamType);
  for (const cookie of upstream.headers.getSetCookie()) responseHeaders.append("set-cookie", cookie);

  const empty = upstream.status === 204 || upstream.status === 304;
  return new NextResponse(empty ? null : upstream.body, { status: upstream.status, headers: responseHeaders });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
