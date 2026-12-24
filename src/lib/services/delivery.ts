import { prisma } from "../db";
import { env } from "../env";
import { errorMessage, safeJsonParse } from "../json";
import { sendEmail } from "../messaging/email";
import type { TenantWithData } from "./conversation";
import { composeOwnerAlert } from "./handoff";

/**
 * A provider accepted a text and later reported that it never arrived. The message is marked failed, and a missed call
 * stops counting as "texted back", so the client's report never claims a rescue that didn't happen.
 */
export async function markMessageUndelivered(messageId: string, error: string): Promise<boolean> {
  const message = await prisma.message.findUnique({ where: { id: messageId } });
  if (!message || message.direction !== "outbound") return false;
  await prisma.message.update({ where: { id: message.id }, data: { status: "failed", error: error.slice(0, 500) } });
  const callSid = safeJsonParse<{ callSid?: string }>(message.meta, {}).callSid;
  if (callSid) await prisma.callEvent.updateMany({ where: { callSid }, data: { textSent: false, skipped: "send_failed" } });
  return true;
}

/** The owner never got the alert about a hot lead: record it, and email whoever wasn't already emailed. */
export async function markAlertUndelivered(tenant: TenantWithData, alertId: string, channel: string, error: string): Promise<void> {
  const alert = await prisma.handoffAlert.findUnique({ where: { id: alertId }, include: { conversation: { include: { contact: true } } } });
  if (!alert) return;
  const note = `${channel}: ${error}`;
  if (alert.errors.includes(note)) return;
  const delivered = alert.deliveredVia.split(",").filter((c) => c && c !== channel);
  const errors = [alert.errors, note].filter(Boolean);
  if (env.resendApiKey) {
    const content = composeOwnerAlert(
      tenant,
      alert.conversation,
      alert.conversation.contact,
      alert.reason,
      safeJsonParse<string[]>(alert.summary, []),
      `${env.publicBaseUrl}/admin/clients/${tenant.id}/conversations?c=${alert.conversationId}`,
      alert.kind !== "question",
    );
    const recipients = [...new Set([delivered.includes("email") ? null : tenant.ownerEmail, env.operatorAlertEmail])].filter((e): e is string => Boolean(e));
    for (const to of recipients) {
      const sent = await sendEmail(to, content.title, `${content.text}\n\n(The ${channel} alert was not delivered: ${error})`, content.html);
      if (sent.ok && to === tenant.ownerEmail) delivered.push("email");
      if (!sent.ok) console.error(`[delivery] backup alert email failed for ${tenant.slug}:`, errorMessage(sent.error));
    }
  }
  await prisma.handoffAlert.update({ where: { id: alertId }, data: { deliveredVia: [...new Set(delivered)].join(","), errors: errors.join("; ") } });
}
