import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { handle, jsonError } from "@/lib/http";
import { eraseContact, exportContactData } from "@/lib/services/gdpr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function tenantOf(contactId: string) {
  return (await prisma.contact.findUnique({ where: { id: contactId }, select: { tenantId: true } }))?.tenantId ?? null;
}

/** GDPR data export (downloads JSON). */
export const GET = handle(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const tenantId = await tenantOf(id);
  if (!tenantId) return jsonError(404, "Contact not found");
  const data = await exportContactData(tenantId, id);
  if (!data) return jsonError(404, "Contact not found");
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="contact-${id}.json"` },
  });
});

/** GDPR erasure. Opt-out record is retained so the person is never messaged again. */
export const DELETE = handle(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const tenantId = await tenantOf(id);
  if (!tenantId) return jsonError(404, "Contact not found");
  await eraseContact(tenantId, id);
  return NextResponse.json({ ok: true });
});
