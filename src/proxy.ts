import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE_NAME = "subradar_session";
const STATIC_DEMO_COOKIE_NAME = "subradar_static_demo";

const PROTECTED_PREFIXES = [
  "/dashboard",
  "/upload",
  "/subscriptions",
  "/action-center",
  "/transactions",
];

/**
 * Protects authenticated workspace routes while leaving `/dashboard?demo=true`
 * publicly accessible for zero-friction portfolio reviews and 1-click Demo Mode.
 * Full database-backed token verification runs inside Server Components and API Route Handlers.
 */
export function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  if (!isProtected) {
    return NextResponse.next();
  }

  // Allow public unauthenticated entry to /dashboard?demo=true
  if (pathname === "/dashboard" && searchParams.get("demo") === "true") {
    return NextResponse.next();
  }

  const sessionCookie = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const staticDemoCookie = request.cookies.get(STATIC_DEMO_COOKIE_NAME)?.value;
  if (!sessionCookie && staticDemoCookie !== "1") {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/auth";
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/upload/:path*",
    "/subscriptions/:path*",
    "/action-center/:path*",
    "/transactions/:path*",
  ],
};
