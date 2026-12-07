import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { PRESET_LIST } from "@/lib/demo/presets";
import { handle } from "@/lib/http";
import { isWithinBusinessHours } from "@/lib/time";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async () => {
  const tenants = await prisma.tenant.findMany({
    where: { isDemo: true },
    orderBy: { createdAt: "asc" },
    include: { catalogItems: { orderBy: { sortOrder: "asc" } }, faqs: { select: { id: true } } },
  });
  const presetByName = new Map(PRESET_LIST.map((p) => [p.tenant.name, p]));
  return NextResponse.json({
    presets: PRESET_LIST.map((p) => ({ key: p.key, label: p.label, emoji: p.emoji, tagline: p.tagline, sampleQuestions: p.sampleQuestions, country: p.tenant.country })),
    tenants: tenants.map((t) => {
      const preset = presetByName.get(t.name);
      return {
        id: t.id,
        name: t.name,
        niche: t.niche,
        presetKey: preset?.key ?? null,
        isProspect: t.slug.startsWith("prospect-"),
        country: t.country,
        currency: t.currency,
        timezone: t.timezone,
        avgOrderValue: t.avgOrderValue,
        closeRate: t.closeRate,
        monthlyFee: t.monthlyFee,
        ownerName: t.ownerName,
        openNow: isWithinBusinessHours(t),
        catalog: t.catalogItems.map((c) => ({ name: c.name, price: c.price, available: c.available })),
        faqCount: t.faqs.length,
        sampleQuestions: preset?.sampleQuestions ?? [],
      };
    }),
  });
});
