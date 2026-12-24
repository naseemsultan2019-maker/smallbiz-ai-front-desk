import type { Contact, Conversation, Message, Prisma } from "@prisma/client";
import { prisma } from "../db";
import { env } from "../env";
import { errorMessage, safeJsonParse } from "../json";
import { isOptedOut } from "../compliance";
import { describeHours, formatLocal, isWithinBusinessHours } from "../time";
import { resolveTwilioCredentials, sendTwilioMessage, twilioStatusCallback, type SendResult } from "../messaging/twilio";
import { sendHttpSms } from "../messaging/httpsms";
import { countryProfile } from "../regions";
import { isWithinMetaWindow, sendMetaDm } from "../messaging/meta";
import type { AiTenantContext, Channel, CustomerDetails, HistoryTurn } from "../ai/types";
import { formatPhone } from "../phone";

export type TenantWithData = Prisma.TenantGetPayload<{ include: { catalogItems: true; faqs: true } }>;

export async function loadTenant(where: Prisma.TenantWhereUniqueInput): Promise<TenantWithData | null> {
  return prisma.tenant.findUnique({
    where,
    include: { catalogItems: { orderBy: { sortOrder: "asc" } }, faqs: { orderBy: { sortOrder: "asc" } } },
  });
}

export async function loadTenantByTwilioNumber(number: string): Promise<TenantWithData | null> {
  return loadTenant({ twilioNumber: number });
}

/** Client whose Android phone (httpSMS) uses this SIM number. */
export async function loadTenantByAndroidNumber(number: string): Promise<TenantWithData | null> {
  return loadTenant({ androidPhoneNumber: number });
}

export function buildTenantContext(tenant: TenantWithData, now: Date = new Date()): AiTenantContext {
  return {
    name: tenant.name,
    niche: tenant.niche,
    ownerName: tenant.ownerName,
    timezone: tenant.timezone,
    hoursDescription: describeHours(tenant),
    isOpenNow: isWithinBusinessHours(tenant, now),
    localTime: formatLocal(tenant, now),
    address: tenant.address,
    website: tenant.website,
    bookingLink: tenant.bookingLink,
    orderLink: tenant.orderLink,
    brandTone: tenant.brandTone,
    customPrompt: tenant.customPrompt,
    languageNote: countryProfile(tenant.country).languageNote,
    catalog: tenant.catalogItems.map((c) => ({
      name: c.name,
      price: c.price,
      description: c.description,
      category: c.category,
      available: c.available,
    })),
    faqs: tenant.faqs.map((f) => ({ question: f.question, answer: f.answer })),
  };
}

type ContactKey = { phone: string } | { psid: string } | { igsid: string };

export async function getOrCreateContact(tenantId: string, key: ContactKey, name?: string | null): Promise<Contact> {
  if ("phone" in key) {
    return prisma.contact.upsert({
      where: { tenantId_phone: { tenantId, phone: key.phone } },
      create: { tenantId, phone: key.phone, name: name ?? null },
      update: name ? { name } : {},
    });
  }
  if ("psid" in key) {
    return prisma.contact.upsert({
      where: { tenantId_psid: { tenantId, psid: key.psid } },
      create: { tenantId, psid: key.psid, name: name ?? null },
      update: name ? { name } : {},
    });
  }
  return prisma.contact.upsert({
    where: { tenantId_igsid: { tenantId, igsid: key.igsid } },
    create: { tenantId, igsid: key.igsid, name: name ?? null },
    update: name ? { name } : {},
  });
}

export async function getOrCreateConversation(
  tenantId: string,
  contactId: string,
  channel: Channel,
  opts: { source?: string; isSandbox?: boolean } = {},
): Promise<Conversation> {
  return prisma.conversation.upsert({
    where: { tenantId_contactId_channel: { tenantId, contactId, channel } },
    create: { tenantId, contactId, channel, source: opts.source ?? "inbound", isSandbox: opts.isSandbox ?? false },
    update: {},
  });
}

export function contactLabel(contact: Contact): string {
  return contact.name ?? (contact.phone ? formatPhone(contact.phone) : contact.psid ? "Messenger user" : contact.igsid ? "Instagram user" : "Customer");
}

export function contactDetails(contact: Contact): Partial<CustomerDetails> {
  const details = safeJsonParse<Partial<CustomerDetails>>(contact.details, {});
  return { ...details, name: contact.name ?? details.name ?? null, email: contact.email ?? details.email ?? null };
}

export async function mergeContactDetails(contact: Contact, details: CustomerDetails): Promise<Contact> {
  const existing = safeJsonParse<Partial<CustomerDetails>>(contact.details, {});
  const merged: Partial<CustomerDetails> = { ...existing };
  for (const [k, v] of Object.entries(details) as Array<[keyof CustomerDetails, string | null]>) {
    if (v && v.trim()) merged[k] = v.trim();
  }
  return prisma.contact.update({
    where: { id: contact.id },
    data: {
      details: JSON.stringify(merged),
      name: contact.name ?? merged.name ?? null,
      email: contact.email ?? merged.email ?? null,
    },
  });
}

/** Transcript for the prompt. `excludeIds` = the customer messages being answered now (they are passed separately). */
export async function loadHistory(conversationId: string, limit = 20, excludeIds: string[] = []): Promise<HistoryTurn[]> {
  const rows = await prisma.message.findMany({
    where: { conversationId, status: { notIn: ["blocked"] }, ...(excludeIds.length ? { id: { notIn: excludeIds } } : {}) },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return rows
    .reverse()
    .filter((m) => m.status !== "note")
    .map((m) => ({ role: m.sender === "customer" ? "customer" : m.sender === "owner" ? "owner" : "assistant", text: m.body }));
}

export async function recordInbound(params: {
  tenantId: string;
  conversation: Conversation;
  body: string;
  externalId?: string | null;
  meta?: Record<string, unknown>;
  at?: Date;
}): Promise<Message | null> {
  const at = params.at ?? new Date();
  try {
    const msg = await prisma.message.create({
      data: {
        tenantId: params.tenantId,
        conversationId: params.conversation.id,
        direction: "inbound",
        sender: "customer",
        channel: params.conversation.channel,
        body: params.body,
        externalId: params.externalId ?? null,
        status: "received",
        meta: JSON.stringify(params.meta ?? {}),
        createdAt: at,
      },
    });
    await prisma.conversation.update({
      where: { id: params.conversation.id },
      data: { lastInboundAt: at, lastCustomerMessageAt: at, followUpDueAt: null },
    });
    return msg;
  } catch (err) {
    // Unique violation on externalId = webhook retry/duplicate delivery.
    if ((err as { code?: string }).code === "P2002") return null;
    throw err;
  }
}

export async function isDuplicateExternalId(externalId: string | null | undefined): Promise<boolean> {
  if (!externalId) return false;
  return (await prisma.message.findUnique({ where: { externalId }, select: { id: true } })) !== null;
}

export interface OutboundParams {
  tenant: TenantWithData;
  conversation: Conversation;
  contact: Contact;
  body: string;
  sender: "ai" | "owner" | "system";
  meta?: Record<string, unknown>;
  /** For proactive (non-reply) sends Meta's 24h window must be respected. Replies to an inbound message are always inside it. */
  now?: Date;
  /** STOP/START/HELP confirmations are carrier-required and may be sent to an opted-out number. */
  complianceMessage?: boolean;
}

export interface OutboundResult {
  message: Message;
  delivered: boolean;
  simulated: boolean;
  blockedReason?: string;
}

export function isSimulated(tenant: { isDemo: boolean }, conversation: { isSandbox: boolean }): boolean {
  return tenant.isDemo || conversation.isSandbox || env.dryRunOutbound;
}

/**
 * Single choke point for every customer-facing outbound message. Enforces opt-out
 * and Meta's 24-hour window, sends live (or simulates for demo/sandbox tenants),
 * and records the message with its delivery status.
 */
export async function sendOutbound(p: OutboundParams): Promise<OutboundResult> {
  const now = p.now ?? new Date();
  const simulated = isSimulated(p.tenant, p.conversation);
  let blockedReason: string | undefined;
  let result: SendResult = { ok: false, error: "not attempted" };

  if (p.conversation.channel === "sms") {
    if (!p.contact.phone) blockedReason = "Contact has no phone number";
    else if (!p.complianceMessage && (await isOptedOut(p.tenant.id, p.contact.phone))) blockedReason = "Recipient opted out (STOP)";
  } else if (!isWithinMetaWindow(p.conversation.lastCustomerMessageAt, now)) {
    blockedReason = "Outside Meta 24-hour messaging window";
  }

  // Write the row BEFORE calling the provider so a crash mid-send leaves an auditable "pending" record
  // (it is never auto-resent, which avoids double-texting a customer).
  let message: Message = await prisma.message.create({
    data: {
      tenantId: p.tenant.id,
      conversationId: p.conversation.id,
      direction: "outbound",
      sender: p.sender,
      channel: p.conversation.channel,
      body: p.body,
      status: blockedReason ? "blocked" : "pending",
      error: blockedReason ?? null,
      meta: JSON.stringify(p.meta ?? {}),
      createdAt: now,
    },
  });
  if (blockedReason) return { message, delivered: false, simulated, blockedReason };

  try {
    if (simulated) {
      result = { ok: true };
    } else if (p.conversation.channel === "sms") {
      if (p.tenant.smsProvider === "android") {
        // Sent from the client's own SIM via httpSMS, so the customer sees the number they called.
        if (!p.tenant.httpsmsApiKey) result = { ok: false, error: "httpSMS API key not configured" };
        else if (!p.tenant.androidPhoneNumber) result = { ok: false, error: "Client has no Android phone number" };
        else result = await sendHttpSms(p.tenant.httpsmsApiKey, p.tenant.androidPhoneNumber, p.contact.phone!, p.body, message.id);
      } else {
        const creds = resolveTwilioCredentials(p.tenant);
        if (!creds) result = { ok: false, error: "Twilio credentials not configured" };
        else if (!p.tenant.twilioNumber) result = { ok: false, error: "Tenant has no Twilio number" };
        else result = await sendTwilioMessage(creds, p.tenant.twilioNumber, p.contact.phone!, p.body, twilioStatusCallback(`message=${message.id}`));
      }
    } else {
      const recipient = p.conversation.channel === "messenger" ? p.contact.psid : p.contact.igsid;
      if (!p.tenant.metaPageAccessToken) result = { ok: false, error: "Meta page access token not configured" };
      else if (!recipient) result = { ok: false, error: "Contact has no Meta recipient id" };
      else result = await sendMetaDm(p.tenant.metaPageAccessToken, recipient, p.body);
    }
  } catch (err) {
    result = { ok: false, error: errorMessage(err) };
  }

  const status = !result.ok ? "failed" : simulated ? "simulated" : "sent";
  const update = async (externalId: string | null) => {
    // Only a still-"pending" row takes the new status: a failure callback can beat this write, and must not be overwritten by "sent".
    const moved = await prisma.message.updateMany({ where: { id: message.id, status: "pending" }, data: { status, externalId, error: result.ok ? null : (result.error ?? null) } });
    if (moved.count === 0) await prisma.message.update({ where: { id: message.id }, data: { externalId } });
    return prisma.message.findUniqueOrThrow({ where: { id: message.id } });
  };
  try {
    message = await update(result.ok ? (result.externalId ?? null) : null);
  } catch (err) {
    // The message WAS sent; a provider id we've already stored (e.g. an echo recorded first) must not turn that into an error.
    if ((err as { code?: string }).code !== "P2002") {
      console.error("[outbound] failed to update message status", errorMessage(err));
      throw err;
    }
    message = await update(null);
  }
  if (status === "sent" || status === "simulated") {
    await prisma.conversation.update({ where: { id: p.conversation.id }, data: { lastOutboundAt: now } });
  }
  if (status === "failed") console.error(`[outbound] ${p.conversation.channel} send failed for tenant ${p.tenant.slug}: ${message.error}`);
  return { message, delivered: status === "sent" || status === "simulated", simulated };
}

export async function recordSystemNote(tenantId: string, conversation: Conversation, body: string, at: Date = new Date()): Promise<Message> {
  return prisma.message.create({
    data: {
      tenantId,
      conversationId: conversation.id,
      direction: "outbound",
      sender: "system",
      channel: conversation.channel,
      body,
      status: "note",
      createdAt: at,
    },
  });
}
