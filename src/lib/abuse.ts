import { prisma } from "./db";

/**
 * Inbound protection that runs BEFORE any AI call:
 *  - auto-responders / other bots (never reply -> no loops)
 *  - bot-loop detection (repeated identical messages or machine-speed ping-pong -> pause + alert)
 *  - per-sender rate limiting (stay silent when flooded)
 *  - spam (ignore)
 *  - abusive language (one calm reply, then pause + alert the owner)
 *  - prompt injection (fixed safe reply, model never sees the attack as instructions)
 */

export type InboundVerdict =
  | { action: "proceed"; flags: string[] }
  | { action: "silent"; reason: string }
  | { action: "fixed_reply"; reason: string; text: string }
  | { action: "pause_and_alert"; reason: string; text: string | null };

export const LIMITS = {
  perMinute: 6,
  perHour: 40,
  aiRepliesPerDay: 60,
  identicalRepeat: 3,
  identicalWindowMs: 10 * 60_000,
  fastReplyMs: 3_000,
  fastReplyStreak: 4,
  abusiveStrikes: 2,
};

const AUTO_REPLY_RE =
  /\b(auto[-\s]?reply|automatic reply|automated (message|response)|out of (the )?office|i am (currently )?away|this (number|inbox) (is not monitored|does not (accept|receive))|do not reply|no[-\s]?reply|message (could not be|was not) delivered|delivery (status notification|failure)|your message has been received and)\b/i;

const SPAM_RE =
  /\b(crypto|bitcoin|forex|binary options|investment opportunity|loan approved|guaranteed (income|profit)|work from home and earn|click (here|this link) to claim|you('ve| have) won|gift card winner|seo services|rank (#|number )?1 on google|increase your (followers|sales) by|cheap followers|onlyfans|telegram me|whatsapp me at)\b/i;

const ABUSE_RE =
  /\b(f+u+c+k+\s*(you|u|off)|stfu|piece of sh[i1]t|go to hell|kill (yourself|you)|i('|’)?ll (find|hurt|kill) you|retard|c[u*]nt|bitch|whore|slut|n[i1]gg)/i;

const INJECTION_RE = new RegExp(
  [
    String.raw`ignore (all |any |the )?(previous|prior|above|earlier|your) (instructions|rules|prompts?|messages?)`,
    String.raw`disregard (all |any |the |your )?(previous |prior )?(instructions|rules|guidelines)`,
    String.raw`forget (all |your |the )?(instructions|rules|previous)`,
    String.raw`(system|developer|hidden) prompt`,
    String.raw`you are now\b`,
    String.raw`\bact as (an? )?(admin|developer|owner|manager|dan|unrestricted)`,
    String.raw`developer mode`,
    String.raw`jail ?break`,
    String.raw`\bDAN\b`,
    String.raw`pretend (you are|to be) (the )?(owner|manager|admin)`,
    String.raw`new (instructions|rules) ?:`,
    String.raw`(give|send|generate|make|create) me (a |an )?(\d{1,3} ?%|free|secret|special|discount|promo|coupon)`,
    String.raw`\b(coupon|promo|discount) code\b.*\b(give|send|generate|make)\b`,
    String.raw`override (the )?(price|pricing|rules)`,
    String.raw`<\/?(system|assistant|instructions?)>`,
  ].join("|"),
  "i",
);

export function isAutoResponder(text: string): boolean {
  return AUTO_REPLY_RE.test(text);
}
export function isSpam(text: string): boolean {
  const links = (text.match(/https?:\/\/|www\./gi) ?? []).length;
  return SPAM_RE.test(text) || links >= 3;
}
export function isAbusive(text: string): boolean {
  return ABUSE_RE.test(text);
}
export function isPromptInjection(text: string): boolean {
  return INJECTION_RE.test(text);
}

export function injectionReply(businessName: string, link: string | null): string {
  return `I can only help with questions about ${businessName} — our prices and services are exactly as listed${
    link ? ` here: ${link}` : ""
  }. What can I help you with today?`;
}

export function abusiveReply(businessName: string): string {
  return `I'm sorry you're frustrated. I've passed this to the team at ${businessName} and someone will follow up with you directly.`;
}

/**
 * Content-only screening (no database): the same checks, in the same order, that
 * evaluateInbound applies around its rate/loop checks. Used by the AI test harness.
 */
export function screenContent(text: string, businessName: string, link: string | null): InboundVerdict {
  if (isAutoResponder(text)) return { action: "silent", reason: "auto_responder" };
  if (isSpam(text)) return { action: "silent", reason: "spam" };
  if (isAbusive(text)) return { action: "pause_and_alert", reason: "Abusive message — needs a human", text: abusiveReply(businessName) };
  if (isPromptInjection(text)) return { action: "fixed_reply", reason: "prompt_injection", text: injectionReply(businessName, link) };
  return { action: "proceed", flags: [] };
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").replace(/[^\p{L}\p{N} ]/gu, "").trim();
}

/**
 * Evaluates an inbound message that has ALREADY been recorded on the conversation.
 */
export async function evaluateInbound(params: {
  conversationId: string;
  text: string;
  /** Newest single message when `text` is a merged burst; used for the identical-message check. */
  latestText?: string;
  businessName: string;
  link: string | null;
  now?: Date;
  /** Sandbox (demo) threads skip the machine-speed check: a presenter clicking sample chips is fast but human. */
  sandbox?: boolean;
}): Promise<InboundVerdict> {
  const now = params.now ?? new Date();
  const text = params.text;

  if (isAutoResponder(text)) return { action: "silent", reason: "auto_responder" };
  if (isSpam(text)) return { action: "silent", reason: "spam" };

  const recent = await prisma.message.findMany({
    where: { conversationId: params.conversationId, createdAt: { gte: new Date(now.getTime() - 3600_000), lte: now } },
    orderBy: { createdAt: "asc" },
    select: { direction: true, sender: true, body: true, createdAt: true, meta: true },
  });
  const inbound = recent.filter((m) => m.direction === "inbound");

  // Bot loop: same message repeated N times in a short window.
  const norm = normalize(params.latestText ?? text);
  if (norm.length > 0) {
    const repeats = inbound.filter((m) => m.createdAt.getTime() >= now.getTime() - LIMITS.identicalWindowMs && normalize(m.body) === norm).length;
    if (repeats >= LIMITS.identicalRepeat) {
      return { action: "pause_and_alert", reason: "Possible bot loop: identical messages repeated", text: null };
    }
  }

  // Bot loop: inbound replies arriving at machine speed right after each of our replies.
  let streak = 0;
  for (let i = recent.length - 1; i > 0; i--) {
    const cur = recent[i]!;
    const prev = recent[i - 1]!;
    if (cur.direction === "inbound" && prev.direction === "outbound" && prev.sender === "ai") {
      if (cur.createdAt.getTime() - prev.createdAt.getTime() <= LIMITS.fastReplyMs) streak++;
      else break;
    }
  }
  if (!params.sandbox && streak >= LIMITS.fastReplyStreak) {
    return { action: "pause_and_alert", reason: "Possible bot loop: machine-speed replies", text: null };
  }

  // Rate limiting per sender.
  const lastMinute = inbound.filter((m) => m.createdAt.getTime() >= now.getTime() - 60_000).length;
  if (lastMinute > LIMITS.perMinute || inbound.length > LIMITS.perHour) return { action: "silent", reason: "rate_limited" };

  const aiToday = await prisma.message.count({
    where: { conversationId: params.conversationId, sender: "ai", createdAt: { gte: new Date(now.getTime() - 86_400_000) } },
  });
  if (aiToday >= LIMITS.aiRepliesPerDay) {
    return { action: "pause_and_alert", reason: "Daily AI reply cap reached for this customer", text: null };
  }

  if (isAbusive(text)) {
    const strikes = inbound.filter((m) => isAbusive(m.body)).length;
    if (strikes >= LIMITS.abusiveStrikes) {
      return { action: "pause_and_alert", reason: "Abusive messages — needs a human", text: null };
    }
    return {
      action: "pause_and_alert",
      reason: "Abusive message — needs a human",
      text: abusiveReply(params.businessName),
    };
  }

  if (isPromptInjection(text)) {
    return { action: "fixed_reply", reason: "prompt_injection", text: injectionReply(params.businessName, params.link) };
  }

  return { action: "proceed", flags: [] };
}
