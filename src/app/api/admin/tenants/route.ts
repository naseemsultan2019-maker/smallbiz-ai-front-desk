import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { handle } from "@/lib/http";
import { createTenant, tenantInput } from "@/lib/services/tenants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async () => {
  const tenants = await prisma.tenant.findMany({
    orderBy: [{ isDemo: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      niche: true,
      country: true,
      currency: true,
      timezone: true,
      isDemo: true,
      active: true,
      twilioNumber: true,
      metaPageId: true,
      _count: { select: { conversations: true, handoffAlerts: true, catalogItems: true, faqs: true } },
    },
  });
  return NextResponse.json({ tenants });
});

export const POST = handle(async (req: Request) => {
  const input = tenantInput.parse(await req.json());
  const tenant = await createTenant(input);
  return NextResponse.json({ tenant }, { status: 201 });
});
