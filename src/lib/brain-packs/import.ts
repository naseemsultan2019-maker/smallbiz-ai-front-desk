import { z } from "zod";
import { prisma } from "../db";
import { safeJsonParse } from "../json";
import { DAY_KEYS, isValidHHMM } from "../time";
import { createTenant, tenantInput, updateTenant, type TenantInput } from "../services/tenants";

/**
 * Maps a niche "brain pack" seed file (brain-packs/seed/by-locale/<LOCALE>/<NN-pack>.seed.json)
 * onto our Tenant + CatalogItem + Faq models.
 *
 * Field notes:
 *  - Our model stores the QUIET window (start -> end, wrapping midnight). Current seeds carry both
 *    quietHoursStart/End (quiet window) and sendWindowStart/End; the send window wins when present.
 *    Older seeds put the send window in quietHours*, so a morning-to-evening window is inverted.
 *  - businessHours may carry a "holidays" list; only mon..sun ranges are imported.
 *  - Seeds carry no owner contact. Demo/sample imports alert by email to a reserved
 *    example.com address (never deliverable, and demo tenants never send anyway); a live import
 *    must be given a real owner phone or email.
 */
const seedSchema = z.object({
  seedId: z.string(),
  packKey: z.string(),
  locale: z.string(),
  currency: z.string(),
  name: z.string(),
  niche: z.string(),
  brandTone: z.string().default(""),
  customPrompt: z.string().default(""),
  missedCallTemplate: z.string().optional(),
  afterHoursTemplate: z.string().optional(),
  commentKeywords: z.string().optional(),
  commentReplyVariations: z.union([z.string(), z.array(z.string())]).optional(),
  businessHours: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
  timezone: z.string(),
  quietHoursStart: z.string().optional(),
  quietHoursEnd: z.string().optional(),
  sendWindowStart: z.string().optional(),
  sendWindowEnd: z.string().optional(),
  avgOrderValue: z.number().optional(),
  closeRate: z.number().optional(),
  followUpHours: z.number().optional(),
  bookingLink: z.string().nullable().optional(),
  catalogItems: z
    .array(z.object({ name: z.string(), price: z.string(), description: z.string().default(""), category: z.string().default(""), available: z.boolean().default(true) }))
    .default([]),
  faqs: z.array(z.object({ question: z.string(), answer: z.string() })).default([]),
  phase1: z
    .object({
      tenantDefaults: z
        .object({
          countryCode: z.string().optional(),
          textbackCooldownMin: z.number().optional(),
          dialTimeoutSeconds: z.number().optional(),
        })
        .passthrough()
        .optional(),
    })
    .passthrough()
    .optional(),
  full: z
    .object({
      sampleBusiness: z.object({ ownerName: z.string().optional(), locationText: z.string().optional(), bookingUrl: z.string().optional() }).passthrough().optional(),
    })
    .passthrough()
    .optional(),
});

export type BrainPackSeed = z.infer<typeof seedSchema>;

const ORDER_PACKS = new Set(["boutique", "bakery", "ecommerce"]);
const LOCALE_COUNTRY: Record<string, string> = { UK: "GB", EU: "DE" };

export interface ImportOptions {
  demo: boolean;
  ownerPhone?: string | null;
  ownerEmail?: string | null;
}

const clamp = (n: number | undefined, min: number, max: number, fallback: number) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Converts a seed's sending window into our quiet window when needed. */
export function quietWindowFromSeed(start?: string, end?: string): { quietHoursStart?: string; quietHoursEnd?: string } {
  if (!start || !end || !isValidHHMM(start) || !isValidHHMM(end)) return {};
  const s = toMinutes(start);
  const e = toMinutes(end);
  // A window that starts in the morning and ends in the evening is a SEND window: quiet hours are the inverse.
  if (s < e && s <= 12 * 60 && e >= 17 * 60) return { quietHoursStart: end, quietHoursEnd: start };
  return { quietHoursStart: start, quietHoursEnd: end };
}

function hoursFromSeed(raw: BrainPackSeed["businessHours"]): Record<string, Array<[string, string]>> {
  const obj = typeof raw === "string" ? safeJsonParse<Record<string, unknown>>(raw, {}) : (raw ?? {});
  const out: Record<string, Array<[string, string]>> = {};
  for (const day of DAY_KEYS) {
    const ranges = obj[day];
    if (!Array.isArray(ranges)) continue;
    out[day] = ranges.filter((r): r is [string, string] => Array.isArray(r) && r.length === 2 && isValidHHMM(String(r[0])) && isValidHHMM(String(r[1])));
  }
  return out;
}

export function slugForSeed(seed: Pick<BrainPackSeed, "packKey" | "locale">): string {
  return `pack-${seed.packKey.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${seed.locale.toLowerCase()}`;
}

/** Pure mapping: seed JSON -> validated TenantInput (throws ZodError with field paths on bad data). */
export function seedToTenantInput(raw: unknown, opts: ImportOptions): TenantInput {
  const seed = seedSchema.parse(raw);
  const td = seed.phase1?.tenantDefaults ?? {};
  const country = (td.countryCode ?? LOCALE_COUNTRY[seed.locale] ?? seed.locale).toUpperCase();
  const variations =
    typeof seed.commentReplyVariations === "string" ? safeJsonParse<unknown>(seed.commentReplyVariations, []) : (seed.commentReplyVariations ?? []);
  const link = seed.bookingLink ?? seed.full?.sampleBusiness?.bookingUrl ?? null;
  const ownerEmail = opts.ownerEmail ?? (opts.demo && !opts.ownerPhone ? `owner@${slugForSeed(seed)}.example.com` : null);
  const alertChannels: Array<"sms" | "email"> = [];
  if (opts.ownerPhone) alertChannels.push("sms");
  if (ownerEmail) alertChannels.push("email");
  if (!alertChannels.length) throw new Error("A live (non-demo) import needs --owner-phone or --owner-email for handoff alerts");

  return tenantInput.parse({
    name: seed.name,
    niche: seed.niche.slice(0, 80),
    country,
    currency: seed.currency,
    timezone: seed.timezone,
    businessHours: hoursFromSeed(seed.businessHours),
    // Newer seeds carry an explicit send window; its inverse is the quiet window. Older seeds only have quietHours*.
    ...(seed.sendWindowStart && seed.sendWindowEnd && isValidHHMM(seed.sendWindowStart) && isValidHHMM(seed.sendWindowEnd)
      ? { quietHoursStart: seed.sendWindowEnd, quietHoursEnd: seed.sendWindowStart }
      : quietWindowFromSeed(seed.quietHoursStart, seed.quietHoursEnd)),
    ownerName: seed.full?.sampleBusiness?.ownerName ?? "",
    ownerPhone: opts.ownerPhone ?? null,
    ownerEmail,
    alertChannels,
    bookingLink: ORDER_PACKS.has(seed.packKey) ? null : link,
    orderLink: ORDER_PACKS.has(seed.packKey) ? link : null,
    address: seed.full?.sampleBusiness?.locationText ?? null,
    brandTone: seed.brandTone.slice(0, 200) || undefined,
    customPrompt: seed.customPrompt,
    missedCallTemplate: seed.missedCallTemplate,
    afterHoursTemplate: seed.afterHoursTemplate,
    avgOrderValue: seed.avgOrderValue,
    closeRate: seed.closeRate,
    followUpHours: clamp(seed.followUpHours, 1, 168, 4),
    cooldownMinutes: clamp(td.textbackCooldownMin, 0, 10_080, 60),
    ringTimeoutSeconds: clamp(td.dialTimeoutSeconds, 5, 60, 20),
    commentKeywords: seed.commentKeywords,
    commentReplyVariations: Array.isArray(variations) ? variations.filter((v): v is string => typeof v === "string" && v.trim().length >= 2).slice(0, 20) : [],
    isDemo: opts.demo,
    catalogItems: seed.catalogItems.map((c) => ({ name: c.name, price: c.price, description: c.description.slice(0, 500), category: c.category.slice(0, 100), available: c.available })),
    faqs: seed.faqs.map((f) => ({ question: f.question.slice(0, 300), answer: f.answer.slice(0, 1500) })),
  });
}

export type ImportOutcome = { slug: string; name: string; action: "created" | "updated" | "skipped"; tenantId: string };

/** Creates (or with replace=true, updates in place) the tenant for one seed. Idempotent by deterministic slug. */
export async function importSeed(raw: unknown, opts: ImportOptions & { replace: boolean }): Promise<ImportOutcome> {
  const seed = seedSchema.parse(raw);
  const input = seedToTenantInput(raw, opts);
  const slug = slugForSeed(seed);
  const existing = await prisma.tenant.findUnique({ where: { slug }, select: { id: true } });
  if (existing) {
    if (!opts.replace) return { slug, name: input.name, action: "skipped", tenantId: existing.id };
    await updateTenant(existing.id, input);
    return { slug, name: input.name, action: "updated", tenantId: existing.id };
  }
  const created = await createTenant(input);
  await prisma.tenant.update({ where: { id: created.id }, data: { slug } });
  return { slug, name: input.name, action: "created", tenantId: created.id };
}
