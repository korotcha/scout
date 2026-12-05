import { NextResponse, type NextRequest } from "next/server";

const OWNER_EMAIL = "korotcha@yandex.ru";

export function proxy(request: NextRequest) {
  // Public development mode: no sign-in. Use a shared development identity
  // to preserve existing API workflows and ownership checks.
  // This endpoint was a temporary internal diagnostic, not a product feature.
  if (request.nextUrl.pathname === "/api/debug-screener") {
    return new NextResponse(null, { status: 404 });
  }

  const headers = new Headers(request.headers);
  headers.set("oai-authenticated-user-id", "scout-owner");
  headers.set("oai-authenticated-user-email", OWNER_EMAIL);
  headers.set("oai-authenticated-user-full-name", encodeURIComponent("SCOUT Owner"));
  headers.set("oai-authenticated-user-full-name-encoding", "percent-encoded-utf-8");
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.svg).*)"],
};
