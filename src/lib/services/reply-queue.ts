import type { Conversation, Message } from "@prisma/client";
import { prisma } from "../db";
import { env } from "../env";
import { errorMessage, safeJsonParse } from "../json";
import { runAiTurn, type AiTurnResult } from "./ai-turn";
import { loadTenant, recordSystemNote, type TenantWithData } from "./conversation";

/** Schedules work to run after the webhook has been answered. */
export type Defer = (task: () => Promise<void>) => Promise<void>;

/** Messages older than this, relative to the newest one, are history rather than part of the same burst. */
const BURST_WINDOW_MS = 10 * 60_000;
/** A reply still owed after this long was lost (crash, redeploy, serverless timeout). */
const LOST_AFTER_MS = 2 * 60_000;
/** Past this, "Hi! How can we help?" is more confusing than silence; the message stays visible in the dashboard. */
const TOO_LATE_MS = 60 * 60_000;

interface ReplyJob {
  tenant: TenantWithData;
  conversationId: string;
  messageId: string;
  /** Fixed clock for tests and the simulator; real traffic uses the moment the reply is written. */
  now?: Date;
  /** Slow media work (photo description, voice transcript). Its result replaces the "[photo]" marker in the prompt. */
  enrich?: () => Promise<string | null>;
  afterTurn?: (turn: AiTurnResult) => Promise<void>;
}

/**
 * Owes the customer one AI answer for `messageId`.
 *
 * With `defer` (webhooks) it returns null at once and answers after the response, waiting a few seconds first:
 * people send "hi", "magkano", "rebond po" as three messages, and should get one answer, not three.
 * Without `defer` (simulator, tests) it answers immediately and returns the turn.
 */
export async function queueReply(job: ReplyJob & { defer?: Defer }): Promise<AiTurnResult | null> {
  await prisma.conversation.update({
    where: { id: job.conversationId },
    data: { awaitingReplyId: job.messageId, awaitingReplyAt: new Date(), replyClaimedAt: null },
  });
  if (!job.defer) return answer(job, 0);
  await job.defer(async () => {
    await answer(job, env.replyDebounceMs);
  });
  return null;
}

const SUPERSEDED: AiTurnResult = { outcome: "superseded", reason: "newer_message", reply: null, provider: null, degraded: false, outbound: null, handoff: null, questionAlert: null };

async function answer(job: ReplyJob, debounceMs: number): Promise<AiTurnResult> {
  if (job.enrich) {
    const text = await job.enrich();
    if (text) {
      const row = await prisma.message.findUniqueOrThrow({ where: { id: job.messageId } });
      await prisma.message.update({ where: { id: row.id }, data: { meta: JSON.stringify({ ...safeJsonParse<Record<string, unknown>>(row.meta, {}), aiText: text }) } });
    }
  }
  if (debounceMs > 0) await new Promise((resolve) => setTimeout(resolve, debounceMs));

  const claim = await prisma.conversation.updateMany({
    where: { id: job.conversationId, awaitingReplyId: job.messageId, replyClaimedAt: null },
    data: { replyClaimedAt: new Date() },
  });
  const turn = claim.count === 0 ? { ...SUPERSEDED } : await answerClaimed(job);
  await job.afterTurn?.(turn);
  return turn;
}

function promptText(m: Message): string {
  return safeJsonParse<{ aiText?: string }>(m.meta, {}).aiText ?? m.body;
}

/** The customer messages nobody has answered yet, oldest first, always ending with the claimed one. */
async function unansweredBurst(conversation: Conversation, claimed: Message): Promise<Message[]> {
  const lastReply = await prisma.message.findFirst({
    where: { conversationId: conversation.id, direction: "outbound", status: { notIn: ["note", "blocked"] } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const since = Math.max(claimed.createdAt.getTime() - BURST_WINDOW_MS, lastReply?.createdAt.getTime() ?? 0, conversation.handledInboundAt?.getTime() ?? 0);
  const earlier = await prisma.message.findMany({
    where: { conversationId: conversation.id, direction: "inbound", id: { not: claimed.id }, createdAt: { gt: new Date(since) } },
    orderBy: { createdAt: "desc" },
    take: 9,
  });
  return [...earlier.reverse(), claimed];
}

async function answerClaimed(job: ReplyJob): Promise<AiTurnResult> {
  const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: job.conversationId }, include: { contact: true } });
  const claimed = await prisma.message.findUniqueOrThrow({ where: { id: job.messageId } });
  const stillMine = { id: job.conversationId, awaitingReplyId: job.messageId };
  // The owner may have stepped in during the wait.
  if (!conversation.aiEnabled) {
    await prisma.conversation.updateMany({ where: stillMine, data: { awaitingReplyId: null, awaitingReplyAt: null, replyClaimedAt: null } });
    return { ...SUPERSEDED, reason: "paused" };
  }
  const burst = await unansweredBurst(conversation, claimed);
  const { contact, ...conversationRow } = conversation;
  const turn = await runAiTurn({
    tenant: job.tenant,
    conversation: conversationRow,
    contact,
    inboundText: burst.map(promptText).join("\n"),
    latestText: claimed.body,
    inboundIds: burst.map((m) => m.id),
    now: job.now,
    isCurrent: async () => (await prisma.conversation.count({ where: { ...stillMine, aiEnabled: true } })) > 0,
  });
  if (turn.outcome === "superseded") return turn;
  await prisma.conversation.updateMany({ where: stillMine, data: { awaitingReplyId: null, awaitingReplyAt: null, replyClaimedAt: null } });
  await prisma.conversation.update({ where: { id: job.conversationId }, data: { handledInboundAt: claimed.createdAt } });
  return turn;
}

export interface RecoverySummary {
  recovered: number;
  alreadyAnswered: number;
  errors: number;
}

/**
 * Answers customers whose reply was lost when the server stopped mid-turn. Run by the scheduler/cron.
 * Safe to run concurrently: each conversation is claimed atomically, and one that already got an answer is only tidied up.
 */
export async function recoverMissedReplies(now: Date = new Date()): Promise<RecoverySummary> {
  const summary: RecoverySummary = { recovered: 0, alreadyAnswered: 0, errors: 0 };
  const lost = {
    awaitingReplyId: { not: null },
    awaitingReplyAt: { lt: new Date(now.getTime() - LOST_AFTER_MS), gt: new Date(now.getTime() - TOO_LATE_MS) },
    OR: [{ replyClaimedAt: null }, { replyClaimedAt: { lt: new Date(now.getTime() - LOST_AFTER_MS) } }],
  };
  const rows = await prisma.conversation.findMany({ where: { ...lost, aiEnabled: true, tenant: { active: true } }, take: 50, orderBy: { awaitingReplyAt: "asc" } });
  for (const convo of rows) {
    try {
      const claim = await prisma.conversation.updateMany({ where: { id: convo.id, ...lost }, data: { replyClaimedAt: new Date() } });
      if (claim.count === 0) continue;
      const message = await prisma.message.findUnique({ where: { id: convo.awaitingReplyId! } });
      const answered =
        !message ||
        (await prisma.message.count({
          where: { conversationId: convo.id, direction: "outbound", status: { notIn: ["note", "blocked", "failed"] }, createdAt: { gte: message.createdAt } },
        })) > 0;
      if (answered) {
        await prisma.conversation.updateMany({ where: { id: convo.id, awaitingReplyId: convo.awaitingReplyId }, data: { awaitingReplyId: null, awaitingReplyAt: null, replyClaimedAt: null } });
        summary.alreadyAnswered++;
        continue;
      }
      const tenant = await loadTenant({ id: convo.tenantId });
      if (!tenant) continue;
      await answerClaimed({ tenant, conversationId: convo.id, messageId: message.id });
      summary.recovered++;
    } catch (err) {
      summary.errors++;
      console.error(`[recover] conversation ${convo.id} failed:`, errorMessage(err));
    }
  }
  return summary;
}

/** Pauses that need a person's decision: safety stops, and an operator who switched the AI off on purpose. */
const STICKY_PAUSE = /loop|cap reached|abusive|manually by operator/i;

/**
 * Without this, one handoff or one manual reply would switch the AI off for that customer forever.
 * `before` is the conversation as it was before the new message was recorded.
 */
export async function maybeAutoResume(tenant: Pick<TenantWithData, "id" | "autoResumeHours">, before: Conversation, now: Date): Promise<boolean> {
  if (before.aiEnabled || tenant.autoResumeHours <= 0 || STICKY_PAUSE.test(before.pausedReason ?? "")) return false;
  const lastActivity = Math.max(before.handoffAt?.getTime() ?? 0, before.lastInboundAt?.getTime() ?? 0, before.lastOutboundAt?.getTime() ?? 0);
  if (lastActivity === 0 || now.getTime() - lastActivity < tenant.autoResumeHours * 3600_000) return false;
  const resumed = await prisma.conversation.updateMany({ where: { id: before.id, aiEnabled: false }, data: { aiEnabled: true, status: "active", pausedReason: null } });
  if (resumed.count === 0) return false;
  await recordSystemNote(tenant.id, before, `AI switched back on: the thread was quiet for ${tenant.autoResumeHours}+ hours`, now);
  return true;
}
