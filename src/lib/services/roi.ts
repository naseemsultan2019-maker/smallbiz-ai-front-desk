import { DateTime } from "luxon";
import { prisma } from "../db";
import { formatMoney } from "../regions";

export interface RoiStats {
  from: Date;
  to: Date;
  missedCalls: number;
  missedCallsSaved: number;
  inboundConversations: number;
  dmsAnswered: number;
  smsConversations: number;
  aiReplies: number;
  leadsHandedOff: number;
  questionsCaptured: number;
  commentsConverted: number;
  hotLeads: number;
  leadsEngaged: number;
  estimatedRevenue: number;
  currency: string;
  afterHoursSaves: number;
}

/**
 * ROI = leads we engaged that would otherwise likely be lost:
 *   missed calls texted back + DM conversations answered + comment-to-DM conversions,
 *   multiplied by the tenant's close rate and average order value.
 * Sandbox (demo) traffic is always excluded.
 */
export async function getRoiStats(tenantId: string, from: Date, to: Date): Promise<RoiStats> {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { avgOrderValue: true, closeRate: true, currency: true } });
  const range = { gte: from, lt: to };
  const [missedCalls, missedCallsSaved, afterHoursSaves, dmConvos, smsConvos, aiReplies, handoffs, questions, comments, hot, inbound] = await Promise.all([
    prisma.callEvent.count({ where: { tenantId, missed: true, isSandbox: false, createdAt: range } }),
    prisma.callEvent.count({ where: { tenantId, missed: true, textSent: true, isSandbox: false, createdAt: range } }),
    prisma.callEvent.count({ where: { tenantId, missed: true, textSent: true, reason: "after-hours", isSandbox: false, createdAt: range } }),
    prisma.conversation.count({
      where: { tenantId, isSandbox: false, channel: { in: ["messenger", "instagram"] }, messages: { some: { sender: "ai", status: { in: ["sent", "simulated"] }, createdAt: range } } },
    }),
    prisma.conversation.count({ where: { tenantId, isSandbox: false, channel: "sms", messages: { some: { direction: "inbound", createdAt: range } } } }),
    prisma.message.count({ where: { tenantId, sender: "ai", status: { in: ["sent", "simulated"] }, conversation: { isSandbox: false }, createdAt: range } }),
    prisma.handoffAlert.count({ where: { tenantId, kind: "handoff", isSandbox: false, createdAt: range } }),
    prisma.handoffAlert.count({ where: { tenantId, kind: "question", isSandbox: false, createdAt: range } }),
    prisma.commentEvent.count({ where: { tenantId, dmSent: true, createdAt: range } }),
    prisma.conversation.count({ where: { tenantId, isSandbox: false, leadTemperature: "hot", updatedAt: range } }),
    prisma.conversation.count({ where: { tenantId, isSandbox: false, messages: { some: { direction: "inbound", createdAt: range } } } }),
  ]);
  const leadsEngaged = missedCallsSaved + dmConvos + comments;
  return {
    from,
    to,
    missedCalls,
    missedCallsSaved,
    afterHoursSaves,
    inboundConversations: inbound,
    dmsAnswered: dmConvos,
    smsConversations: smsConvos,
    aiReplies,
    leadsHandedOff: handoffs,
    questionsCaptured: questions,
    commentsConverted: comments,
    hotLeads: hot,
    leadsEngaged,
    estimatedRevenue: Math.round(leadsEngaged * tenant.closeRate * tenant.avgOrderValue),
    currency: tenant.currency,
  };
}

/** Calendar month [start, end) in the tenant's timezone. `monthOffset` 0 = current month, -1 = last month. */
export function monthRange(timezone: string, monthOffset = 0, now: Date = new Date()): { from: Date; to: Date; label: string } {
  const local = DateTime.fromJSDate(now).setZone(timezone).startOf("month").plus({ months: monthOffset });
  return { from: local.toJSDate(), to: local.plus({ months: 1 }).toJSDate(), label: local.toFormat("LLLL yyyy") };
}

/** Plain-text monthly "Value Report" the operator can paste into SMS/WhatsApp/email for the client. */
export function buildValueReport(params: {
  businessName: string;
  ownerName: string;
  monthLabel: string;
  stats: RoiStats;
  monthlyFee: number;
}): string {
  const s = params.stats;
  const money = (n: number) => formatMoney(n, s.currency);
  const roiMultiple = params.monthlyFee > 0 ? s.estimatedRevenue / params.monthlyFee : 0;
  const greet = params.ownerName ? `Hi ${params.ownerName.split(" ")[0]}` : "Hi";
  const lines = [
    `${greet}! Here's your ${params.monthLabel} automation report for ${params.businessName} 📊`,
    "",
    `📞 Missed calls caught & texted back: ${s.missedCallsSaved}${s.afterHoursSaves ? ` (${s.afterHoursSaves} after hours)` : ""}`,
    `💬 Facebook/Instagram DMs answered instantly: ${s.dmsAnswered}`,
    `📝 Comment-to-DM conversations started: ${s.commentsConverted}`,
    `🤖 Total automated replies sent: ${s.aiReplies}`,
    `🔥 Hot leads sent straight to your phone: ${s.leadsHandedOff}`,
    s.questionsCaptured ? `❓ New customer questions captured for your FAQ: ${s.questionsCaptured}` : null,
    "",
    `💰 Estimated revenue recovered: ${money(s.estimatedRevenue)}`,
    params.monthlyFee > 0 && s.estimatedRevenue > 0 ? `That's about ${roiMultiple >= 10 ? Math.round(roiMultiple) : roiMultiple.toFixed(1)}x your ${money(params.monthlyFee)}/mo plan.` : null,
    "",
    s.leadsEngaged > 0
      ? `Every one of those ${s.leadsEngaged} customers got an answer in seconds, day or night, instead of going to a competitor. Reply here anytime if you want to tweak prices, FAQs or hours.`
      : `It was a quiet month for inbound leads. Want to try a comment-to-DM promo post this month? Happy to set it up.`,
  ];
  return lines.filter((l): l is string => l !== null).join("\n");
}
