import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { PRESETS, prospectTenant, type PresetKey } from "@/lib/demo/presets";
import { cleanupOldProspects } from "@/lib/demo/session";
import { handle, jsonError } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { slugify, tenantInput } from "@/lib/services/tenants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const body = z.object({
  preset: z.enum(Object.keys(PRESETS) as [PresetKey, ...PresetKey[]]),
  businessName: z.string().trim().min(2).max(80),
  products: z.array(z.object({ name: z.string().trim().max(80), price: z.string().trim().max(30) })).max(3).default([]),
  country: z.enum(["US", "CA", "GB", "IE", "AU", "NZ", "DE", "FR", "ES", "IT", "NL", "PH"]).optional(),
  ownerName: z.string().trim().max(60).optional(),
});

/** Creates a throw-away demo business for a live pitch: prospect's name + 3 products on a niche preset. */
export const POST = handle(async (req: Request) => {
  const rl = rateLimit(`demo-prospect:${clientIp(req)}`, 10, 60 * 60_000);
  if (!rl.ok) return jsonError(429, `Too many demo businesses created — try again in ${rl.retryAfterSec}s`);
  const input = body.parse(await req.json());
  await cleanupOldProspects();
  const draft = prospectTenant(input.preset, input.businessName, input.products, { country: input.country, ownerName: input.ownerName });
  const parsed = tenantInput.parse(draft);
  const { catalogItems, faqs, alertChannels, commentReplyVariations, businessHours, ...rest } = parsed;
  const tenant = await prisma.tenant.create({
    data: {
      ...rest,
      slug: `prospect-${slugify(input.businessName).slice(0, 30)}-${Date.now().toString(36)}`,
      currency: parsed.currency ?? "USD",
      timezone: parsed.timezone ?? "America/New_York",
      quietHoursStart: parsed.quietHoursStart ?? "21:00",
      quietHoursEnd: parsed.quietHoursEnd ?? "08:00",
      alertChannels: alertChannels.join(","),
      commentReplyVariations: JSON.stringify(commentReplyVariations),
      businessHours: JSON.stringify(businessHours),
      isDemo: true,
      catalogItems: { create: catalogItems.map((c, i) => ({ ...c, sortOrder: i })) },
      faqs: { create: faqs.map((f, i) => ({ ...f, sortOrder: i })) },
    },
  });
  return NextResponse.json({ tenantId: tenant.id }, { status: 201 });
});
