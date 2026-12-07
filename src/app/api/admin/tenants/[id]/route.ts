import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { handle, jsonError } from "@/lib/http";
import { tenantInput, tenantToForm, updateTenant } from "@/lib/services/tenants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const tenant = await prisma.tenant.findUnique({
    where: { id },
    include: { catalogItems: { orderBy: { sortOrder: "asc" } }, faqs: { orderBy: { sortOrder: "asc" } } },
  });
  if (!tenant) return jsonError(404, "Client not found");
  return NextResponse.json({ tenant: tenantToForm(tenant) });
});

export const PUT = handle(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  if (!(await prisma.tenant.findUnique({ where: { id }, select: { id: true } }))) return jsonError(404, "Client not found");
  const input = tenantInput.parse(await req.json());
  const tenant = await updateTenant(id, input);
  return NextResponse.json({ tenant });
});

export const DELETE = handle(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const deleted = await prisma.tenant.deleteMany({ where: { id } });
  if (deleted.count === 0) return jsonError(404, "Client not found");
  return NextResponse.json({ ok: true });
});
