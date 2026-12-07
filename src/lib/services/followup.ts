import { prisma } from "../db";
import { errorMessage, safeJsonParse } from "../json";
import { isQuietHours, nextAllowedSendTime } from "../time";
import { countryProfile } from "../regions";
import { isWithinMetaWindow } from "../messaging/meta";
import { recordSystemNote, sendOutbound, type TenantWithData } from "./conversation";
import type { CustomerDetails } from "../ai/types";

export interface FollowUpRunSummary {
  checked: number;
  sent: number;
  rescheduled: number;
  skipped: number;
  errors: number;
}

export function composeFollowUp(tenant: TenantWithData, channel: string, name: string | null, interest: string | null): string {
  const first = name ? ` ${name.split(" ")[0]}` : "";
  const link = tenant.bookingLink ?? tenant.orderLink;
  const about = interest ? ` about ${interest}` : "";
  const optOut = channel === "sms" ? (countryProfile(tenant.country).ratesDisclosure ? " Reply STOP to opt out." : " Text STOP to unsubscribe.") : "";
  return `Hi${first}! Just checking in from ${tenant.name}${about} — still interested? Happy to answer any questions${link ? ` or you can grab a spot here: ${link}` : ""}.${optOut}`;
}

/**
 * Sends ONE polite follow-up to warm/hot leads who went quiet. Safe to run from
 * multiple cron workers concurrently: each conversation is claimed atomically.
 */
export async function runFollowUps(now: Date = new Date()): Promise<FollowUpRunSummary> {
  const summary: FollowUpRunSummary = { checked: 0, sent: 0, rescheduled: 0, skipped: 0, errors: 0 };
  const due = await prisma.conversation.findMany({
    where: {
      followUpDueAt: { lte: now },
      followUpSentAt: null,
      aiEnabled: true,
      status: "active",
      leadTemperature: { in: ["warm", "hot"] },
      tenant: { active: true, followUpEnabled: true },
    },
    include: { contact: true, tenant: { include: { catalogItems: true, faqs: true } } },
    take: 200,
    orderBy: { followUpDueAt: "asc" },
  });

  for (const convo of due) {
    summary.checked++;
    try {
      const tenant = convo.tenant;
      // Customer replied after our last message -> conversation is alive, no nudge needed.
      if (convo.lastInboundAt && convo.lastOutboundAt && convo.lastInboundAt > convo.lastOutboundAt) {
        await prisma.conversation.update({ where: { id: convo.id }, data: { followUpDueAt: null } });
        summary.skipped++;
        continue;
      }
      if (convo.channel !== "sms" && !isWithinMetaWindow(convo.lastCustomerMessageAt, now)) {
        await prisma.conversation.update({ where: { id: convo.id }, data: { followUpDueAt: null } });
        await recordSystemNote(tenant.id, convo, "Follow-up skipped: outside Meta 24-hour window", now);
        summary.skipped++;
        continue;
      }
      if (isQuietHours(tenant, now)) {
        await prisma.conversation.update({ where: { id: convo.id }, data: { followUpDueAt: nextAllowedSendTime(tenant, now) } });
        summary.rescheduled++;
        continue;
      }
      const claim = await prisma.conversation.updateMany({
        where: { id: convo.id, followUpSentAt: null, followUpDueAt: { lte: now } },
        data: { followUpSentAt: now, followUpDueAt: null },
      });
      if (claim.count === 0) {
        summary.skipped++;
        continue;
      }
      const details = safeJsonParse<Partial<CustomerDetails>>(convo.contact.details, {});
      const body = composeFollowUp(tenant, convo.channel, convo.contact.name, details.service_requested ?? null);
      const res = await sendOutbound({ tenant, conversation: convo, contact: convo.contact, body, sender: "ai", now, meta: { kind: "follow_up" } });
      if (res.delivered) summary.sent++;
      else summary.skipped++;
    } catch (err) {
      summary.errors++;
      console.error(`[followup] conversation ${convo.id} failed:`, errorMessage(err));
    }
  }
  return summary;
}
