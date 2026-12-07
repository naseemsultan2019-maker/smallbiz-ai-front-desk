import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { handle, jsonError } from "@/lib/http";
import { buildValueReport, getRoiStats, monthRange } from "@/lib/services/roi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const tenant = await prisma.tenant.findUnique({ where: { id } });
  if (!tenant) return jsonError(404, "Client not found");
  const offset = Math.max(-24, Math.min(0, Number(new URL(req.url).searchParams.get("month") ?? "-1") || 0));
  const range = monthRange(tenant.timezone, offset);
  const stats = await getRoiStats(id, range.from, range.to);
  const report = buildValueReport({ businessName: tenant.name, ownerName: tenant.ownerName, monthLabel: range.label, stats, monthlyFee: tenant.monthlyFee });
  return NextResponse.json({ label: range.label, report, stats });
});
