import { NextResponse } from "next/server";
import { demoGuard, demoState } from "@/lib/demo/session";
import { handle, jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => {
  const url = new URL(req.url);
  const sessionId = url.searchParams.get("sessionId");
  const guard = await demoGuard(req, url.searchParams.get("tenantId") ?? undefined);
  if ("error" in guard) return guard.error;
  if (!sessionId || !/^[a-f0-9]{8,32}$/.test(sessionId)) return jsonError(400, "Invalid sessionId");
  return NextResponse.json(await demoState(guard.tenant, sessionId));
});
