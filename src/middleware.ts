import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth";

function secret(): string {
  return process.env.SESSION_SECRET?.trim() || process.env.ADMIN_PASSWORD?.trim() || "";
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isDemo = pathname.startsWith("/demo") || pathname.startsWith("/api/demo");
  if (isDemo && !["1", "true", "yes", "on"].includes((process.env.DEMO_REQUIRE_LOGIN ?? "").toLowerCase())) return NextResponse.next();

  if (!process.env.ADMIN_PASSWORD?.trim()) {
    if (process.env.NODE_ENV === "production") {
      return new NextResponse("ADMIN_PASSWORD is not configured. Set it in your environment to enable the admin dashboard.", { status: 503 });
    }
    return NextResponse.next(); // local development without a password
  }
  const ok = await verifySessionToken(secret(), req.cookies.get(SESSION_COOKIE)?.value);
  if (ok) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/admin/:path*", "/api/admin/:path*", "/demo/:path*", "/demo", "/api/demo/:path*"],
};
