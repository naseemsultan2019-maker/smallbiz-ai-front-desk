import { prisma } from "./db";
import { COUNTRIES, countryProfile } from "./regions";

/**
 * Carrier/CTIA standard keywords. Matching is done on the whole message
 * (trimmed, case-insensitive, trailing punctuation removed) so that a sentence
 * like "please don't stop texting me" is NOT treated as an opt-out.
 */
export const STOP_KEYWORDS = ["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT", "OPT OUT", "REVOKE", "STOP ALL"];
export const START_KEYWORDS = ["START", "UNSTOP", "YES START", "SUBSCRIBE", "OPT IN", "OPTIN"];
export const HELP_KEYWORDS = ["HELP", "INFO", "SUPPORT"];

export type ComplianceKeyword = "stop" | "start" | "help";

/** All local-language stop words across supported countries (honoured everywhere, since customers travel). */
const EXTRA_STOP = Object.values(COUNTRIES).flatMap((c) => c.extraStopWords);

export function classifyComplianceKeyword(body: string): ComplianceKeyword | null {
  const normalized = body
    .trim()
    .toUpperCase()
    .replace(/[.!?,;:'"]+$/g, "")
    .replace(/\s+/g, " ");
  if (STOP_KEYWORDS.includes(normalized) || EXTRA_STOP.includes(normalized)) return "stop";
  if (START_KEYWORDS.includes(normalized)) return "start";
  if (HELP_KEYWORDS.includes(normalized)) return "help";
  return null;
}

export async function isOptedOut(tenantId: string, phone: string): Promise<boolean> {
  const row = await prisma.optOut.findUnique({ where: { tenantId_phone: { tenantId, phone } } });
  return row !== null;
}

export async function recordOptOut(tenantId: string, phone: string, keyword: string): Promise<void> {
  await prisma.optOut.upsert({
    where: { tenantId_phone: { tenantId, phone } },
    create: { tenantId, phone, keyword: keyword.toUpperCase().slice(0, 32) },
    update: { keyword: keyword.toUpperCase().slice(0, 32) },
  });
}

export async function removeOptOut(tenantId: string, phone: string): Promise<void> {
  await prisma.optOut.deleteMany({ where: { tenantId, phone } });
}

/**
 * Wording differs by market: US/CA (CTIA) customarily include "Msg & data rates may apply";
 * UK/EU/AU/NZ use plain opt-out wording (PECR / ePrivacy / Spam Act 2003 require a working, free opt-out).
 */
export function stopConfirmationText(businessName: string, country = "US"): string {
  const c = countryProfile(country);
  return c.ratesDisclosure
    ? `${businessName}: You're unsubscribed and will receive no further messages. Reply START to resubscribe.`
    : `${businessName}: You've been unsubscribed and won't receive any more messages from us. Text START to opt back in.`;
}

export function startConfirmationText(businessName: string, country = "US"): string {
  const c = countryProfile(country);
  return c.ratesDisclosure
    ? `${businessName}: You're resubscribed. Reply STOP to opt out, HELP for help. Msg & data rates may apply.`
    : `${businessName}: You're opted back in. Text STOP at any time to unsubscribe.`;
}

export function helpText(businessName: string, contact: string | null, country = "US"): string {
  const c = countryProfile(country);
  const reach = contact ? ` Reach us directly at ${contact}.` : "";
  return c.ratesDisclosure
    ? `${businessName}: Automated assistant for customer questions & bookings.${reach} Reply STOP to opt out. Msg & data rates may apply.`
    : `${businessName}: Automated assistant for questions & bookings.${reach} Text STOP to unsubscribe (free).`;
}
