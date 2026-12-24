import type { Contact, Conversation, HandoffAlert } from "@prisma/client";
import { prisma } from "../db";
import { env } from "../env";
import { errorMessage } from "../json";
import { formatPhone, normalizePhone } from "../phone";
import { countryOfE164 } from "../regions";
import { resolveTwilioCredentials, sendTwilioMessage, twilioStatusCallback } from "../messaging/twilio";
import { sendEmail } from "../messaging/email";
import { sendSemaphoreSms, toSemaphoreNumber } from "../messaging/semaphore";
import { sendHttpSms } from "../messaging/httpsms";
import { isSimulated, recordSystemNote, type TenantWithData } from "./conversation";

export type AlertChannel = "sms" | "whatsapp" | "email";

export function parseAlertChannels(raw: string): AlertChannel[] {
  const set = new Set(
    raw
      .split(",")
      .map((c) => c.trim().toLowerCase())
      .filter((c): c is AlertChannel => c === "sms" || c === "whatsapp" || c === "email"),
  );
  return set.size ? [...set] : ["sms"];
}

const CHANNEL_LABEL: Record<string, string> = { sms: "SMS", messenger: "Messenger", instagram: "Instagram" };

export interface OwnerAlertContent {
  title: string;
  text: string;
  html: string;
}

export function composeOwnerAlert(
  tenant: Pick<TenantWithData, "name">,
  conversation: Pick<Conversation, "channel">,
  contact: Pick<Contact, "name" | "phone">,
  reasonLabel: string,
  bullets: string[],
  dashboardUrl: string,
  aiPaused = true,
): OwnerAlertContent {
  const who = contact.name ?? (contact.phone ? formatPhone(contact.phone) : "A customer");
  const title = `🔥 Lead for ${tenant.name}: ${reasonLabel}`;
  const phoneLines = contact.phone ? [`📞 ${contact.phone}`, `Call: tel:${contact.phone}`, `Text: sms:${contact.phone}`] : [`Reply in ${CHANNEL_LABEL[conversation.channel] ?? conversation.channel} inbox`];
  const text = [
    title,
    `${who} via ${CHANNEL_LABEL[conversation.channel] ?? conversation.channel}`,
    ...bullets.slice(0, 3).map((b) => `• ${b}`),
    ...phoneLines,
    aiPaused ? `AI is paused on this thread. View: ${dashboardUrl}` : `AI is still handling the chat. View: ${dashboardUrl}`,
  ].join("\n");
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = `<div style="font-family:system-ui,sans-serif;max-width:520px">
<h2 style="margin:0 0 8px">${esc(title)}</h2>
<p style="margin:0 0 12px;color:#555">${esc(who)} via ${esc(CHANNEL_LABEL[conversation.channel] ?? conversation.channel)}</p>
<ul>${bullets
    .slice(0, 3)
    .map((b) => `<li>${esc(b)}</li>`)
    .join("")}</ul>
${
  contact.phone
    ? `<p><a href="tel:${esc(contact.phone)}" style="background:#16a34a;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Call ${esc(formatPhone(contact.phone))}</a>
&nbsp;<a href="sms:${esc(contact.phone)}" style="background:#2563eb;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Text them</a></p>`
    : ""
}
<p style="color:#888;font-size:13px">${aiPaused ? "AI auto-replies are paused on this conversation." : "The AI is still handling this chat."} <a href="${esc(dashboardUrl)}">Open conversation</a></p></div>`;
  return { title, text, html };
}

/**
 * Which rail carries SMS owner alerts:
 *  - "semaphore": owner has a Philippine mobile and SEMAPHORE_API_KEY is set (one-way, ~₱0.56, arrives from the
 *    client's approved sender name, so it's obviously an alert and not a customer).
 *  - "android": the client uses their own Android phone (httpSMS) and Semaphore isn't available, so the alert is
 *    texted from the shop SIM to the owner's personal mobile (useless if both are the same phone — use email then).
 *  - "twilio": everything else (the original behaviour).
 */
export function smsAlertRail(
  tenant: Pick<TenantWithData, "ownerPhone" | "country" | "smsProvider" | "httpsmsApiKey" | "androidPhoneNumber">,
): "semaphore" | "android" | "twilio" {
  const to = normalizePhone(tenant.ownerPhone, tenant.country);
  if (env.semaphoreApiKey && toSemaphoreNumber(to)) return "semaphore";
  if (tenant.smsProvider === "android" && tenant.httpsmsApiKey && tenant.androidPhoneNumber && to !== tenant.androidPhoneNumber) return "android";
  return "twilio";
}

/** Sends one alert on every channel independently, so one failure never blocks the others. */
export async function sendToOwner(
  tenant: TenantWithData,
  channels: AlertChannel[],
  content: OwnerAlertContent,
  opts: { simulated: boolean; alertId?: string },
): Promise<{ deliveredVia: AlertChannel[]; errors: string[] }> {
  const { simulated, alertId } = opts;
  const deliveredVia: AlertChannel[] = [];
  const errors: string[] = [];
  const callback = (channel: AlertChannel) => (alertId ? twilioStatusCallback(`alert=${alertId}&channel=${channel}`) : undefined);
  for (const channel of channels) {
    try {
      if (simulated) {
        deliveredVia.push(channel);
        continue;
      }
      if (channel === "email") {
        if (!tenant.ownerEmail) throw new Error("owner email not set");
        const r = await sendEmail(tenant.ownerEmail, content.title, content.text, content.html);
        if (!r.ok) throw new Error(r.error);
      } else if (channel === "sms" && smsAlertRail(tenant) !== "twilio") {
        const to = normalizePhone(tenant.ownerPhone, tenant.country);
        if (!to) throw new Error("owner phone not set");
        const rail = smsAlertRail(tenant);
        const r =
          rail === "semaphore"
            ? await sendSemaphoreSms(to, content.text, tenant.semaphoreSenderName)
            : await sendHttpSms(tenant.httpsmsApiKey!, tenant.androidPhoneNumber!, to, content.text);
        if (!r.ok) throw new Error(r.error);
      } else {
        const creds = resolveTwilioCredentials(tenant);
        if (!creds) throw new Error("Twilio credentials not configured");
        if (channel === "sms") {
          const to = normalizePhone(tenant.ownerPhone, tenant.country);
          // Alphanumeric sender IDs (e.g. "GlowClinic") are one-way and only allowed in some countries (UK/EU/AU/NZ, not US/CA).
          const ownerCountry = to ? countryOfE164(to) : null;
          const from = tenant.alphaSenderId && ownerCountry?.alphaSenderAllowed ? tenant.alphaSenderId : (env.twilioAlertFrom ?? tenant.twilioNumber);
          if (!to) throw new Error("owner phone not set");
          if (!from) throw new Error("no sending number for alerts");
          const r = await sendTwilioMessage(creds, from, to, content.text, callback("sms"));
          if (!r.ok) throw new Error(r.error);
        } else {
          const to = normalizePhone(tenant.ownerWhatsapp ?? tenant.ownerPhone, tenant.country);
          const from = env.twilioWhatsappFrom;
          if (!to) throw new Error("owner WhatsApp number not set");
          if (!from) throw new Error("TWILIO_WHATSAPP_FROM not configured");
          const r = await sendTwilioMessage(creds, `whatsapp:${normalizePhone(from) ?? from}`, `whatsapp:${to}`, content.text, callback("whatsapp"));
          if (!r.ok) throw new Error(r.error);
        }
      }
      deliveredVia.push(channel);
    } catch (err) {
      errors.push(`${channel}: ${errorMessage(err)}`);
    }
  }
  return { deliveredVia, errors };
}

export interface DispatchResult {
  alert: HandoffAlert;
  content: OwnerAlertContent;
  deliveredVia: AlertChannel[];
  errors: string[];
}

/**
 * Pauses AI on the conversation and alerts the business owner on every configured
 * channel. Channels are attempted independently so one failure never blocks the others.
 */
export async function dispatchOwnerAlert(params: {
  tenant: TenantWithData;
  conversation: Conversation;
  contact: Contact;
  reasonLabel: string;
  bullets: string[];
  now?: Date;
  /** handoff (default) pauses the AI; question keeps the AI running; loop pauses without marking the lead hot. */
  kind?: "handoff" | "question" | "loop";
}): Promise<DispatchResult> {
  const { tenant, conversation, contact } = params;
  const now = params.now ?? new Date();
  const kind = params.kind ?? "handoff";
  const bullets = params.bullets.slice(0, 3);
  const pauses = kind !== "question";

  if (pauses) {
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        aiEnabled: false,
        status: "paused",
        pausedReason: params.reasonLabel,
        handoffAt: now,
        followUpDueAt: null,
        ...(kind === "handoff" ? { leadTemperature: "hot" } : {}),
      },
    });
  }

  const dashboardUrl = `${env.publicBaseUrl}/admin/clients/${tenant.id}/conversations?c=${conversation.id}`;
  const content = composeOwnerAlert(tenant, conversation, contact, params.reasonLabel, bullets, dashboardUrl, pauses);
  const channels = parseAlertChannels(tenant.alertChannels);
  const simulated = isSimulated(tenant, conversation);

  // Stored before sending: a crash mid-send still leaves the lead on the dashboard, and Twilio's status callback can find it.
  const { id: alertId } = await prisma.handoffAlert.create({
    data: {
      tenantId: tenant.id,
      conversationId: conversation.id,
      kind,
      reason: params.reasonLabel,
      summary: JSON.stringify(bullets),
      channels: channels.join(","),
      isSandbox: conversation.isSandbox,
      createdAt: now,
    },
    select: { id: true },
  });

  const result = await sendToOwner(tenant, channels, content, { simulated, alertId });
  // Twilio can report a failure before the last channel has even been tried; keep what it said.
  const early = (await prisma.handoffAlert.findUnique({ where: { id: alertId }, select: { errors: true } }))?.errors ?? "";
  const deliveredVia = result.deliveredVia.filter((channel) => !early.includes(`${channel}: `));
  const errors = early ? [early, ...result.errors] : result.errors;
  if (errors.length) console.error(`[handoff] alert delivery issues for ${tenant.slug}:`, errors.join("; "));

  const alert = await prisma.handoffAlert.update({ where: { id: alertId }, data: { deliveredVia: deliveredVia.join(","), errors: errors.join("; ") } });
  await recordSystemNote(
    tenant.id,
    conversation,
    `Owner alerted (${deliveredVia.join(", ") || "no channel delivered"})${pauses ? " — AI paused" : ""}: ${params.reasonLabel}`,
    new Date(now.getTime() + 1),
  );
  return { alert, content, deliveredVia, errors };
}
