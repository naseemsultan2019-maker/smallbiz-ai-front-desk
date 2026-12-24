import type { Conversation, Message } from "@prisma/client";
import { prisma } from "../db";
import {
  classifyComplianceKeyword,
  helpText,
  isOptedOut,
  recordOptOut,
  removeOptOut,
  startConfirmationText,
  stopConfirmationText,
} from "../compliance";
import { formatPhone, normalizePhone } from "../phone";
import { countryProfile } from "../regions";
import { isWithinBusinessHours } from "../time";
import type { AiTurnResult } from "./ai-turn";
import { maybeAutoResume, queueReply, type Defer } from "./reply-queue";
import { getOrCreateContact, getOrCreateConversation, recordInbound, sendOutbound, type TenantWithData } from "./conversation";

/** Placeholder caller IDs Twilio uses for withheld/anonymous/restricted callers. Never text these. */
export const TWILIO_WITHHELD_CALLER_IDS = new Set(["+266696687", "+7378742833", "+2562533", "+8656696", "+86282452253"]);

export const MISSED_STATUSES = new Set(["no-answer", "busy", "failed", "canceled"]);

export type MissedReason = "no-answer" | "busy" | "failed" | "canceled" | "after-hours" | "no-forwarding";

type TemplateTenant = Pick<TenantWithData, "name" | "bookingLink" | "orderLink" | "ownerName"> &
  Partial<Pick<TenantWithData, "metaPageId" | "privacyNoticeUrl">>;

/** m.me link that opens the client's Facebook Page in Messenger (the channel most Filipino customers prefer). */
export function messengerLink(tenant: Partial<Pick<TenantWithData, "metaPageId">>): string {
  return tenant.metaPageId ? `https://m.me/${tenant.metaPageId}` : "";
}

/**
 * Placeholders: {business} {owner} {name} {link} (booking, else order link) {messenger} (m.me link) {privacy} (privacy notice URL).
 * Unknown values collapse cleanly so a missing link never leaves "book here:" dangling.
 */
export function renderTemplate(template: string, tenant: TemplateTenant, contactName?: string | null): string {
  const link = tenant.bookingLink ?? tenant.orderLink ?? "";
  const messenger = messengerLink(tenant);
  const privacy = tenant.privacyNoticeUrl ?? "";
  // A placeholder with no value removes its whole phrase ("Chat with us on Messenger: {messenger}") instead of leaving it dangling.
  const dropPhrase = (text: string, key: string) => text.replace(new RegExp(`[^.!?\\n]*\\{${key}\\}[^.!?\\n]*[.!?]?`, "g"), "");
  let out = template;
  if (!link) {
    // Drop "You can also book here: {link}" back to the previous comma or sentence, unless that is the whole text.
    const without = out.replace(/[^,.!?\n]*\{link\}[^.!?\n]*[.!?]?/g, "").replace(/,\s*$/, ".");
    if (/\p{L}/u.test(without)) out = without;
  }
  if (!messenger) out = dropPhrase(out, "messenger");
  if (!privacy) out = dropPhrase(out, "privacy");
  return out
    .replace(/\{business\}/g, tenant.name)
    .replace(/\{owner\}/g, tenant.ownerName || "our team")
    .replace(/\{name\}/g, contactName ?? "")
    .replace(/\{link\}/g, link)
    .replace(/\{messenger\}/g, messenger)
    .replace(/\{privacy\}/g, privacy)
    .replace(/\s+([,.!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/(book here|order here|here):?\s*$/i, "")
    .trim();
}

/**
 * Footer for the first proactive text a contact ever gets. The client's own footer wins; otherwise
 * countries that need it (PH: NTC MC 03-03-2005 opt-out + Data Privacy Act notice) get a short default.
 */
export function firstContactFooter(tenant: TemplateTenant & Pick<TenantWithData, "firstMessageFooter" | "country">): string {
  if (tenant.firstMessageFooter.trim()) return renderTemplate(tenant.firstMessageFooter, tenant);
  if (!countryProfile(tenant.country).firstContactOptOutFooter) return "";
  return tenant.privacyNoticeUrl ? `Reply STOP to opt out. Privacy: ${tenant.privacyNoticeUrl}` : "Reply STOP to opt out.";
}

/** Owner, family, suppliers, staff: numbers the system must never auto-text or store conversations for. */
export function isIgnoredNumber(tenant: Pick<TenantWithData, "ignoredNumbers" | "country">, e164: string | null): boolean {
  if (!e164) return false;
  return tenant.ignoredNumbers
    .split(/[,\n;]+/)
    .map((n) => normalizePhone(n, tenant.country))
    .some((n) => n === e164);
}

export interface MissedCallResult {
  sent: boolean;
  skipped?: "invalid_number" | "opted_out" | "cooldown" | "already_processed" | "disabled" | "ignored";
  conversation?: Conversation;
  message?: Message;
}

/**
 * Records a missed call and (at most once per CallSid, and at most once per caller per
 * cooldown window) texts the caller the tenant's missed-call or after-hours template.
 */
export async function processMissedCall(params: {
  tenant: TenantWithData;
  callSid: string;
  from: string;
  to: string;
  reason: MissedReason;
  now?: Date;
  isSandbox?: boolean;
}): Promise<MissedCallResult> {
  const { tenant } = params;
  const now = params.now ?? new Date();
  const from = normalizePhone(params.from, tenant.country);
  // Calls from the owner's family/suppliers are not leads: store nothing, text nothing.
  if (isIgnoredNumber(tenant, from)) return { sent: false, skipped: "ignored" };

  await prisma.callEvent.upsert({
    where: { callSid: params.callSid },
    create: {
      tenantId: tenant.id,
      callSid: params.callSid,
      fromPhone: from ?? params.from,
      toPhone: params.to,
      status: params.reason,
      missed: true,
      reason: params.reason,
      isSandbox: params.isSandbox ?? false,
      createdAt: now,
    },
    update: { status: params.reason, missed: true, reason: params.reason },
  });

  const finish = async (skipped: NonNullable<MissedCallResult["skipped"]>): Promise<MissedCallResult> => {
    await prisma.callEvent.update({ where: { callSid: params.callSid }, data: { skipped } });
    return { sent: false, skipped };
  };

  // Atomic claim so concurrent/duplicate Twilio callbacks can only text once.
  const claim = await prisma.callEvent.updateMany({
    where: { callSid: params.callSid, textSent: false, skipped: null },
    data: { skipped: "processing" },
  });
  if (claim.count === 0) return { sent: false, skipped: "already_processed" };

  if (!tenant.missedCallEnabled) return finish("disabled");
  if (!from || TWILIO_WITHHELD_CALLER_IDS.has(from)) return finish("invalid_number");
  if (await isOptedOut(tenant.id, from)) return finish("opted_out");

  const cooldownStart = new Date(now.getTime() - tenant.cooldownMinutes * 60_000);
  const recentText = await prisma.callEvent.findFirst({
    where: { tenantId: tenant.id, fromPhone: from, textSent: true, createdAt: { gte: cooldownStart }, callSid: { not: params.callSid } },
  });
  const contact = await getOrCreateContact(tenant.id, { phone: from });
  const recentOutbound = await prisma.message.findFirst({
    where: {
      tenantId: tenant.id,
      direction: "outbound",
      channel: "sms",
      status: { in: ["sent", "simulated"] },
      createdAt: { gte: cooldownStart },
      conversation: { contactId: contact.id },
    },
  });
  if (recentText || recentOutbound) return finish("cooldown");

  const conversation = await getOrCreateConversation(tenant.id, contact.id, "sms", { source: "missed_call", isSandbox: params.isSandbox });
  const afterHours = params.reason === "after-hours";
  let body = renderTemplate(afterHours ? tenant.afterHoursTemplate : tenant.missedCallTemplate, tenant, contact.name);
  const footer = firstContactFooter(tenant);
  if (footer) {
    const everTexted = await prisma.message.findFirst({
      where: { tenantId: tenant.id, direction: "outbound", channel: "sms", status: { in: ["sent", "simulated"] }, conversation: { contactId: contact.id } },
      select: { id: true },
    });
    if (!everTexted && !body.includes(footer)) body = `${body} ${footer}`;
  }

  const sent = await sendOutbound({
    tenant,
    conversation,
    contact,
    body,
    sender: "ai",
    now,
    meta: { kind: "missed_call_textback", reason: params.reason, callSid: params.callSid },
  });

  await prisma.callEvent.update({
    where: { callSid: params.callSid },
    data: { textSent: sent.delivered, skipped: sent.delivered ? null : (sent.blockedReason ?? "send_failed") },
  });
  const updated = await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      source: conversation.lastInboundAt ? conversation.source : "missed_call",
      leadTemperature: conversation.leadTemperature === "cold" ? "warm" : conversation.leadTemperature,
      followUpDueAt:
        sent.delivered && tenant.followUpEnabled && !conversation.followUpSentAt && conversation.aiEnabled
          ? new Date(now.getTime() + tenant.followUpHours * 3600_000)
          : conversation.followUpDueAt,
    },
  });
  return { sent: sent.delivered, conversation: updated, message: sent.message };
}

/** Decides whether a call should ring the owner's phone or go straight to text-back. */
export function routeIncomingCall(tenant: TenantWithData, now: Date = new Date()): { action: "dial"; number: string } | { action: "textback"; reason: MissedReason } {
  if (!isWithinBusinessHours(tenant, now)) return { action: "textback", reason: "after-hours" };
  const forward = normalizePhone(tenant.forwardingNumber, tenant.country);
  if (!forward) return { action: "textback", reason: "no-forwarding" };
  return { action: "dial", number: forward };
}

export type InboundSmsResult =
  | { kind: "duplicate" }
  | { kind: "ignored" }
  | { kind: "invalid_sender" }
  | { kind: "compliance"; keyword: "stop" | "start" | "help"; reply: Message }
  | { kind: "opted_out" }
  | { kind: "ai_disabled"; conversation: Conversation }
  | { kind: "paused"; conversation: Conversation }
  | { kind: "queued"; conversation: Conversation }
  | { kind: "ai"; conversation: Conversation; turn: AiTurnResult };

/** Inbound SMS pipeline: dedupe -> compliance keywords -> opt-out -> pause/disabled checks -> AI turn. */
export async function handleInboundSms(params: {
  tenant: TenantWithData;
  from: string;
  body: string;
  messageSid?: string | null;
  numMedia?: number;
  now?: Date;
  isSandbox?: boolean;
  /** Webhooks pass this so the AI answers after the HTTP response (httpSMS and Meta give up after 5 seconds). */
  defer?: Defer;
}): Promise<InboundSmsResult> {
  const { tenant } = params;
  const now = params.now ?? new Date();
  const from = normalizePhone(params.from, tenant.country);
  if (!from) return { kind: "invalid_sender" };
  if (isIgnoredNumber(tenant, from)) return { kind: "ignored" };

  if (params.messageSid) {
    const dup = await prisma.message.findUnique({ where: { externalId: params.messageSid }, select: { id: true } });
    if (dup) return { kind: "duplicate" };
  }

  const rawBody = (params.body ?? "").trim();
  const mediaCount = params.numMedia ?? 0;
  const text = rawBody.length ? (mediaCount > 0 ? `[photo] ${rawBody}` : rawBody) : mediaCount > 0 ? "[photo]" : "";
  const keyword = classifyComplianceKeyword(rawBody);

  const contact = await getOrCreateContact(tenant.id, { phone: from });
  const conversation = await getOrCreateConversation(tenant.id, contact.id, "sms", { source: "inbound", isSandbox: params.isSandbox });
  const recorded = await recordInbound({
    tenantId: tenant.id,
    conversation,
    body: text || "(empty message)",
    externalId: params.messageSid ?? null,
    meta: { keyword, numMedia: mediaCount },
    at: now,
  });
  if (!recorded) return { kind: "duplicate" };

  const contactLine = tenant.ownerPhone ? formatPhone(normalizePhone(tenant.ownerPhone, tenant.country)) : tenant.ownerEmail;
  if (keyword === "stop") {
    // Confirmation goes out first (compliance message), then the hard opt-out is stored.
    const reply = await sendOutbound({ tenant, conversation, contact, body: stopConfirmationText(tenant.name, tenant.country), sender: "system", now, complianceMessage: true });
    await recordOptOut(tenant.id, from, rawBody);
    await prisma.conversation.update({ where: { id: conversation.id }, data: { followUpDueAt: null } });
    return { kind: "compliance", keyword, reply: reply.message };
  }
  if (keyword === "start") {
    await removeOptOut(tenant.id, from);
    const reply = await sendOutbound({ tenant, conversation, contact, body: startConfirmationText(tenant.name, tenant.country), sender: "system", now, complianceMessage: true });
    return { kind: "compliance", keyword, reply: reply.message };
  }
  if (keyword === "help") {
    const reply = await sendOutbound({ tenant, conversation, contact, body: helpText(tenant.name, contactLine ?? null, tenant.country), sender: "system", now, complianceMessage: true });
    return { kind: "compliance", keyword, reply: reply.message };
  }

  if (await isOptedOut(tenant.id, from)) return { kind: "opted_out" };
  await maybeAutoResume(tenant, conversation, now);
  const fresh = await prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
  if (!tenant.smsAiEnabled) return { kind: "ai_disabled", conversation: fresh };
  if (!fresh.aiEnabled) return { kind: "paused", conversation: fresh };

  const turn = await queueReply({ tenant, conversationId: conversation.id, messageId: recorded.id, now: params.now, defer: params.defer });
  if (!turn) return { kind: "queued", conversation: fresh };
  return { kind: "ai", conversation: await prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } }), turn };
}
