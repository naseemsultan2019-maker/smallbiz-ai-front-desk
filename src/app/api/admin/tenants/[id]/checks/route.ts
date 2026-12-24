import { NextResponse } from "next/server";
import { handle, jsonError } from "@/lib/http";
import { loadTenant } from "@/lib/services/conversation";
import { tenantChecks } from "@/lib/services/diagnostics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const tenant = await loadTenant({ id });
  if (!tenant) return jsonError(404, "Client not found");
  return NextResponse.json({ checks: await tenantChecks(tenant) });
});
