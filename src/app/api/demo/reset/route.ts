import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { demoGuard, sandboxIdentity } from "@/lib/demo/session";
import { handle } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request) => {
  const input = z.object({ tenantId: z.string(), sessionId: z.string().regex(/^[a-f0-9]{8,32}$/) }).parse(await req.json());
  const guard = await demoGuard(req, input.tenantId);
  if ("error" in guard) return guard.error;
  const ids = sandboxIdentity(input.sessionId);
  await prisma.$transaction([
    prisma.contact.deleteMany({ where: { tenantId: guard.tenant.id, OR: [{ phone: ids.phone }, { psid: ids.psid }] } }),
    prisma.callEvent.deleteMany({ where: { tenantId: guard.tenant.id, fromPhone: ids.phone } }),
    prisma.optOut.deleteMany({ where: { tenantId: guard.tenant.id, phone: ids.phone } }),
  ]);
  return NextResponse.json({ ok: true });
});
