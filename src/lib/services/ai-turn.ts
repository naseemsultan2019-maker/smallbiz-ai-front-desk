import type { Contact, Conversation, HandoffAlert, Message } from "@prisma/client";
import { prisma } from "../db";
import { evaluateInbound } from "../abuse";
import { generateAiReply, type AiReply } from "../ai";
import { detectHandoffSignals, HANDOFF_REASON_LABEL } from "../handoff-signals";
import {
  buildTenantContext,
  contactDetails,
  contactLabel,
  loadHistory,
  mergeContactDetails,
  sendOutbound,
  type TenantWithData,
} from "./conversation";
import { dispatchOwnerAlert, type OwnerAlertContent } from "./handoff";

export interface AlertSummary {
  alert: HandoffAlert;
  content: OwnerAlertContent;
  deliveredVia: string[];
  errors: string[];
}

export interface AiTurnResult {
  /** superseded = the customer wrote again while the AI was thinking, so the newer turn answers both; ai = AI answered; fixed = safe canned reply (injection); silent = intentionally no reply; paused = safety stop */
  outcome: "ai" | "fixed" | "silent" | "paused" | "superseded";
  reason?: string;
  reply: AiReply | null;
  provider: string | null;
  degraded: boolean;
  outbound: Message | null;
  handoff: AlertSummary | null;
  questionAlert: AlertSummary | null;
}

/**
 * One conversational turn shared by SMS, Messenger, Instagram and the /demo simulator.
 * The inbound message must already be recorded. Webhooks go through reply-queue.ts, which merges bursts first.
 *
 *  1. Abuse/loop/rate-limit/injection screening (no AI call when it fails)
 *  2. Structured AI reply (provider -> fallback) with output guardrails
 *  3. Merge extracted lead details, send reply
 *  4. Handoff (pause + owner alert) or unanswered-question alert (AI keeps running)
 *  5. Schedule a single follow-up for warm/hot leads
 */
export async function runAiTurn(params: {
  tenant: TenantWithData;
  conversation: Conversation;
  contact: Contact;
  /** Everything the customer said since the last reply (a burst is joined with newlines). */
  inboundText: string;
  /** The newest single message, for repeat/loop detection. Defaults to inboundText. */
  latestText?: string;
  /** Ids of the messages in inboundText, so they aren't repeated in the transcript. */
  inboundIds?: string[];
  /** Checked right before sending: false = a newer message has taken over and this draft must not go out. */
  isCurrent?: () => Promise<boolean>;
  now?: Date;
}): Promise<AiTurnResult> {
  const { tenant, conversation } = params;
  const now = params.now ?? new Date();
  const base: Omit<AiTurnResult, "outcome"> = { reply: null, provider: null, degraded: false, outbound: null, handoff: null, questionAlert: null };

  const verdict = await evaluateInbound({
    conversationId: conversation.id,
    text: params.inboundText,
    latestText: params.latestText,
    businessName: tenant.name,
    link: tenant.orderLink ?? tenant.bookingLink,
    now,
    sandbox: conversation.isSandbox,
  });

  if (verdict.action === "silent") {
    await prisma.conversation.update({ where: { id: conversation.id }, data: { followUpDueAt: null } });
    return { ...base, outcome: "silent", reason: verdict.reason };
  }

  if (verdict.action === "fixed_reply") {
    const sent = await sendOutbound({ tenant, conversation, contact: params.contact, body: verdict.text, sender: "ai", now, meta: { guard: verdict.reason } });
    return { ...base, outcome: "fixed", reason: verdict.reason, outbound: sent.message };
  }

  if (verdict.action === "pause_and_alert") {
    let outbound: Message | null = null;
    if (verdict.text) {
      outbound = (await sendOutbound({ tenant, conversation, contact: params.contact, body: verdict.text, sender: "ai", now, meta: { guard: verdict.reason } })).message;
    }
    const isLoop = verdict.reason.toLowerCase().includes("loop") || verdict.reason.toLowerCase().includes("cap");
    const handoff = await dispatchOwnerAlert({
      tenant,
      conversation,
      contact: params.contact,
      reasonLabel: verdict.reason,
      kind: isLoop ? "loop" : "handoff",
      bullets: [
        `${contactLabel(params.contact)} — ${verdict.reason}`,
        `Last message: "${params.inboundText.slice(0, 100)}"`,
        isLoop ? "Check the thread; re-enable AI from the dashboard if it's a real customer" : "Reply personally; AI is paused on this thread",
      ],
      now: new Date(now.getTime() + 1),
    });
    return { ...base, outcome: "paused", reason: verdict.reason, outbound, handoff };
  }

  const history = await loadHistory(conversation.id, 20, params.inboundIds);
  const last = history[history.length - 1];
  if (!params.inboundIds && last && last.role === "customer" && last.text === params.inboundText) history.pop();

  const generated = await generateAiReply({
    tenant: buildTenantContext(tenant, now),
    channel: conversation.channel as "sms" | "messenger" | "instagram",
    history,
    latestMessage: params.inboundText,
    knownDetails: contactDetails(params.contact),
    contactLabel: contactLabel(params.contact),
    source: conversation.source as "missed_call" | "inbound" | "comment",
  });
  const reply = generated.reply;
  if (params.isCurrent && !(await params.isCurrent())) return { ...base, outcome: "superseded", reason: "newer_message" };
  const contact = await mergeContactDetails(params.contact, reply.extracted_customer_details);

  const sent = await sendOutbound({
    tenant,
    conversation: await prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } }),
    contact,
    body: reply.reply_text,
    sender: "ai",
    now,
    meta: {
      intent: reply.intent,
      lead_temperature: reply.lead_temperature,
      provider: generated.provider,
      degraded: generated.degraded,
      guardrails: generated.violations.map((v) => `${v.type}:${v.detail}`),
    },
  });

  const followUpDue =
    !reply.trigger_human_handoff && tenant.followUpEnabled && (reply.lead_temperature === "warm" || reply.lead_temperature === "hot")
      ? new Date(now.getTime() + tenant.followUpHours * 3600_000)
      : null;
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      leadTemperature: reply.lead_temperature,
      lastIntent: reply.intent,
      followUpDueAt: conversation.followUpSentAt ? null : followUpDue,
    },
  });

  let handoff: AlertSummary | null = null;
  let questionAlert: AlertSummary | null = null;
  if (reply.trigger_human_handoff) {
    const ruleReason = detectHandoffSignals(params.inboundText);
    const label =
      HANDOFF_REASON_LABEL[ruleReason ?? (reply.intent === "complaint" ? "angry_customer" : reply.intent === "human_request" ? "human_request" : "ai_decision")];
    handoff = await dispatchOwnerAlert({
      tenant,
      conversation: await prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } }),
      contact,
      reasonLabel: label,
      bullets: reply.handoff_summary,
      now: new Date(now.getTime() + 1),
    });
  } else if (reply.unanswered_question) {
    questionAlert = await dispatchOwnerAlert({
      tenant,
      conversation: await prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } }),
      contact,
      kind: "question",
      reasonLabel: "Question the AI couldn't answer",
      bullets: [
        `${contactLabel(contact)} asked: "${reply.unanswered_question.slice(0, 160)}"`,
        generated.violations.length
          ? `AI draft was blocked by guardrails (${generated.violations.map((v) => v.detail).join(", ")})`
          : "Not covered by the price list / FAQ",
        "Reply to them, then add the answer to the FAQ so the AI knows next time",
      ],
      now: new Date(now.getTime() + 1),
    });
  }

  return { ...base, outcome: "ai", reply, provider: generated.provider, degraded: generated.degraded, outbound: sent.message, handoff, questionAlert };
}
