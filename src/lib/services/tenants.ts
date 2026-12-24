import { z } from "zod";
import { prisma } from "../db";
import { normalizePhone } from "../phone";
import { DAY_KEYS, isValidHHMM, isValidTimezone } from "../time";
import { countryProfile, SUPPORTED_COUNTRIES, SUPPORTED_CURRENCIES } from "../regions";
import { env } from "../env";

const hhmm = z.string().refine(isValidHHMM, "Use 24h HH:mm");
const optionalText = z
  .string()
  .trim()
  .max(2000)
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));
const optionalUrl = z
  .string()
  .trim()
  .max(500)
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^https?:\/\/\S+$/i.test(v), "Must be a full URL starting with http(s)://");

const hoursSchema = z
  .record(z.string(), z.array(z.tuple([hhmm, hhmm])))
  .refine((h) => Object.keys(h).every((k) => (DAY_KEYS as readonly string[]).includes(k)), "Unknown day key");

export const catalogItemInput = z.object({
  name: z.string().trim().min(1).max(200),
  price: z.string().trim().min(1).max(60),
  description: z.string().trim().max(500).default(""),
  category: z.string().trim().max(100).default(""),
  available: z.boolean().default(true),
});

export const faqInput = z.object({
  question: z.string().trim().min(1).max(300),
  answer: z.string().trim().min(1).max(1500),
});

export const tenantInput = z
  .object({
    name: z.string().trim().min(2).max(120),
    niche: z.string().trim().max(80).default("general"),
    country: z.string().trim().toUpperCase().refine((c) => SUPPORTED_COUNTRIES.includes(c), "Unsupported country").default("US"),
    currency: z.string().trim().toUpperCase().refine((c) => SUPPORTED_CURRENCIES.includes(c), "Unsupported currency").optional(),
    timezone: z.string().trim().refine(isValidTimezone, "Unknown IANA timezone (e.g. America/New_York, Europe/London)").optional(),
    businessHours: hoursSchema.default({}),
    quietHoursStart: hhmm.optional(),
    quietHoursEnd: hhmm.optional(),
    twilioNumber: optionalText,
    twilioAccountSid: optionalText,
    twilioAuthToken: optionalText,
    forwardingNumber: optionalText,
    ringTimeoutSeconds: z.coerce.number().int().min(5).max(60).default(20),
    // "twilio" (Twilio number + forwarding) or "android" (client's own phone via httpSMS). Default comes from the country.
    smsProvider: z.enum(["twilio", "android"]).optional(),
    androidPhoneNumber: optionalText.optional(),
    httpsmsApiKey: optionalText.optional(),
    httpsmsWebhookKey: optionalText.optional(),
    semaphoreSenderName: optionalText.refine((v) => v === null || /^[A-Za-z0-9 .-]{1,11}$/.test(v), "Max 11 letters/digits (as approved in Semaphore)").optional(),
    ignoredNumbers: z.string().trim().max(2000).optional(),
    privacyNoticeUrl: optionalUrl.optional(),
    firstMessageFooter: z.string().trim().max(160).optional(),
    metaPageId: optionalText,
    metaPageAccessToken: optionalText,
    instagramAccountId: optionalText,
    ownerName: z.string().trim().max(120).default(""),
    ownerPhone: optionalText,
    ownerEmail: optionalText.refine((v) => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Invalid email"),
    ownerWhatsapp: optionalText,
    alertChannels: z.array(z.enum(["sms", "whatsapp", "email"])).min(1).default(["sms"]),
    alphaSenderId: optionalText.refine((v) => v === null || /^(?=.*[A-Za-z])[A-Za-z0-9 ]{1,11}$/.test(v), "1-11 letters/digits, at least one letter"),
    bookingLink: optionalUrl,
    orderLink: optionalUrl,
    website: optionalUrl,
    address: optionalText,
    brandTone: z.string().trim().max(200).default("friendly, warm and concise"),
    customPrompt: z.string().trim().max(12000).default(""),
    missedCallTemplate: z.string().trim().min(10).max(480).optional(),
    afterHoursTemplate: z.string().trim().min(10).max(480).optional(),
    avgOrderValue: z.coerce.number().min(0).max(1_000_000).default(100),
    closeRate: z.coerce.number().min(0).max(1).default(0.3),
    monthlyFee: z.coerce.number().min(0).max(100_000).default(250),
    cooldownMinutes: z.coerce.number().int().min(0).max(10_080).default(60),
    followUpHours: z.coerce.number().int().min(1).max(168).default(4),
    autoResumeHours: z.coerce.number().int().min(0).max(720).default(24),
    dataRetentionDays: z.coerce.number().int().min(0).max(3650).default(365),
    missedCallEnabled: z.boolean().default(true),
    smsAiEnabled: z.boolean().default(true),
    messengerEnabled: z.boolean().default(true),
    instagramEnabled: z.boolean().default(true),
    commentToDmEnabled: z.boolean().default(true),
    followUpEnabled: z.boolean().default(true),
    commentKeywords: z.string().trim().max(1000).default("price,how much,hm,hmu,link,cost,available,interested,info,dm"),
    commentReplyVariations: z.array(z.string().trim().min(2).max(300)).max(20).default([]),
    isDemo: z.boolean().default(false),
    active: z.boolean().default(true),
    catalogItems: z.array(catalogItemInput).max(500).default([]),
    faqs: z.array(faqInput).max(300).default([]),
  })
  .superRefine((v, ctx) => {
    for (const key of ["twilioNumber", "forwardingNumber", "ownerPhone", "ownerWhatsapp", "androidPhoneNumber"] as const) {
      const raw = v[key];
      if (raw && !normalizePhone(raw, v.country)) ctx.addIssue({ code: "custom", path: [key], message: "Not a valid phone number" });
    }
    for (const raw of splitNumbers(v.ignoredNumbers ?? "")) {
      if (!normalizePhone(raw, v.country)) ctx.addIssue({ code: "custom", path: ["ignoredNumbers"], message: `"${raw}" is not a valid phone number` });
    }
    const provider = v.smsProvider ?? countryProfile(v.country).defaultSmsProvider ?? "twilio";
    if (provider === "android" && !v.isDemo && (v.missedCallEnabled || v.smsAiEnabled)) {
      if (!v.androidPhoneNumber) ctx.addIssue({ code: "custom", path: ["androidPhoneNumber"], message: "Required: the number of the SIM in the client's Android phone" });
      if (!v.httpsmsApiKey) ctx.addIssue({ code: "custom", path: ["httpsmsApiKey"], message: "Required: the httpSMS API key from the phone's account" });
    }
    if (provider === "android" && v.androidPhoneNumber && v.ownerPhone && v.alertChannels.includes("sms")) {
      const shop = normalizePhone(v.androidPhoneNumber, v.country);
      const owner = normalizePhone(v.ownerPhone, v.country);
      const semaphoreCanReach = Boolean(env.semaphoreApiKey) && /^\+639\d{9}$/.test(owner ?? "");
      if (shop && shop === owner && !semaphoreCanReach)
        ctx.addIssue({ code: "custom", path: ["ownerPhone"], message: "This is the shop phone itself, so SMS alerts would text the same phone. Use the owner's personal mobile or email alerts." });
    }
    if (v.alertChannels.includes("email") && !v.ownerEmail) ctx.addIssue({ code: "custom", path: ["ownerEmail"], message: "Required for email alerts" });
    if ((v.alertChannels.includes("sms") || v.alertChannels.includes("whatsapp")) && !v.ownerPhone && !v.ownerWhatsapp)
      ctx.addIssue({ code: "custom", path: ["ownerPhone"], message: "Required for SMS/WhatsApp alerts" });
  });

export type TenantInput = z.infer<typeof tenantInput>;

function splitNumbers(raw: string): string[] {
  return raw
    .split(/[,\n;]+/)
    .map((n) => n.trim())
    .filter(Boolean);
}

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "client"
  );
}

async function uniqueSlug(base: string, excludeId?: string): Promise<string> {
  let slug = base;
  for (let i = 2; i < 1000; i++) {
    const existing = await prisma.tenant.findUnique({ where: { slug }, select: { id: true } });
    if (!existing || existing.id === excludeId) return slug;
    slug = `${base}-${i}`;
  }
  return `${base}-${Date.now()}`;
}

function toData(input: TenantInput) {
  const country = countryProfile(input.country);
  const { catalogItems: _c, faqs: _f, alertChannels, commentReplyVariations, businessHours, ...rest } = input;
  return {
    ...rest,
    currency: input.currency ?? country.currency,
    timezone: input.timezone ?? country.defaultTimezone,
    quietHoursStart: input.quietHoursStart ?? country.quietHours[0],
    quietHoursEnd: input.quietHoursEnd ?? country.quietHours[1],
    twilioNumber: input.twilioNumber ? normalizePhone(input.twilioNumber, input.country) : null,
    forwardingNumber: input.forwardingNumber ? normalizePhone(input.forwardingNumber, input.country) : null,
    ownerPhone: input.ownerPhone ? normalizePhone(input.ownerPhone, input.country) : null,
    ownerWhatsapp: input.ownerWhatsapp ? normalizePhone(input.ownerWhatsapp, input.country) : null,
    smsProvider: input.smsProvider ?? country.defaultSmsProvider ?? "twilio",
    androidPhoneNumber: input.androidPhoneNumber ? normalizePhone(input.androidPhoneNumber, input.country) : null,
    httpsmsApiKey: input.httpsmsApiKey ?? null,
    httpsmsWebhookKey: input.httpsmsWebhookKey ?? null,
    semaphoreSenderName: input.semaphoreSenderName ?? null,
    ignoredNumbers: [...new Set(splitNumbers(input.ignoredNumbers ?? "").map((n) => normalizePhone(n, input.country)).filter((n): n is string => Boolean(n)))].join(","),
    privacyNoticeUrl: input.privacyNoticeUrl ?? null,
    firstMessageFooter: input.firstMessageFooter ?? "",
    alertChannels: alertChannels.join(","),
    commentReplyVariations: JSON.stringify(commentReplyVariations),
    businessHours: JSON.stringify(businessHours),
  };
}

export class TenantConflictError extends Error {}

function mapConflict(err: unknown): never {
  if ((err as { code?: string }).code === "P2002") {
    const target = (err as { meta?: { target?: string[] | string } }).meta?.target;
    throw new TenantConflictError(`Another client already uses this ${Array.isArray(target) ? target.join(", ") : (target ?? "value")}`);
  }
  throw err;
}

export async function createTenant(input: TenantInput) {
  const slug = await uniqueSlug(slugify(input.name));
  try {
    return await prisma.tenant.create({
      data: {
        ...toData(input),
        slug,
        catalogItems: { create: input.catalogItems.map((c, i) => ({ ...c, sortOrder: i })) },
        faqs: { create: input.faqs.map((f, i) => ({ ...f, sortOrder: i })) },
      },
    });
  } catch (err) {
    mapConflict(err);
  }
}

export async function updateTenant(id: string, input: TenantInput) {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.catalogItem.deleteMany({ where: { tenantId: id } });
      await tx.faq.deleteMany({ where: { tenantId: id } });
      return tx.tenant.update({
        where: { id },
        data: {
          ...toData(input),
          catalogItems: { create: input.catalogItems.map((c, i) => ({ ...c, sortOrder: i })) },
          faqs: { create: input.faqs.map((f, i) => ({ ...f, sortOrder: i })) },
        },
      });
    });
  } catch (err) {
    mapConflict(err);
  }
}

/** Serialises a tenant (with catalog/faqs) into the shape the edit form uses. */
export function tenantToForm(t: Awaited<ReturnType<typeof prisma.tenant.findUniqueOrThrow>> & { catalogItems: Array<{ name: string; price: string; description: string; category: string; available: boolean }>; faqs: Array<{ question: string; answer: string }> }) {
  const parse = <T,>(raw: string, fb: T): T => {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fb;
    }
  };
  return {
    ...t,
    businessHours: parse<Record<string, Array<[string, string]>>>(t.businessHours, {}),
    alertChannels: t.alertChannels.split(",").filter(Boolean),
    commentReplyVariations: parse<string[]>(t.commentReplyVariations, []),
    catalogItems: t.catalogItems.map(({ name, price, description, category, available }) => ({ name, price, description, category, available })),
    faqs: t.faqs.map(({ question, answer }) => ({ question, answer })),
  };
}
