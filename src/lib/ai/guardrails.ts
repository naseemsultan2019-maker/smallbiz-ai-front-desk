import type { AiReply, AiTenantContext } from "./types";

/**
 * Output guardrails applied to EVERY AI reply before it can reach a customer.
 *
 * 1. Grounded pricing: every money amount / percentage in the reply must appear
 *    verbatim (numerically) in the tenant's catalog, FAQ or owner instructions.
 * 2. No invented promotions: discount / coupon / promo / "% off" / "free" language is
 *    only allowed when the tenant's own data contains it.
 * 3. Tone: profanity or insulting language in the model's reply is never sent.
 *
 * When a check fails, the reply is replaced by a graceful deflection, the customer's
 * question is captured as `unanswered_question`, and the caller alerts the owner.
 */

// Prefix currency symbols used by our markets: $, A$, NZ$, C$, US$, £, €, ₱; plus EU-style suffix ("12,50 €", "40€") and ISO codes ("EUR 40", "40 GBP", "Php 500", "500 pesos").
const MONEY_PREFIX_RE = /(?:[$£€₱]|\b(?:USD|AUD|NZD|CAD|GBP|EUR|PHP)\.?\s?)\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/gi;
const MONEY_SUFFIX_RE = /\b(\d{1,3}(?:[.\s]\d{3})+|\d+)(?:,(\d{1,2}))?\s?(?:€|\b(?:EUR|GBP|USD|AUD|NZD|CAD|PHP|pesos?)\b)/gi;
// Filipino shorthand "P500" / "P1,500" (capital P glued to 3+ digits, so "P2" or "4P" never match).
const PESO_P_RE = /\bP(\d{1,3}(?:,\d{3})+|\d{3,})(?:\.(\d{1,2}))?\b/g;
const PERCENT_RE = /(\d{1,3})\s?%/g;
const PROMO_RE = /\b(discount(?:ed)?|coupon|promo(?:tion)?(?:\s*code)?|voucher|deal|sale price|special offer|% ?off|percent off|bogo|buy one get one|complimentary|on the house|for free|free of charge|waive[ds]?)\b/i;
const RUDE_RE = /\b(f+u+c+k\w*|sh[i1]t\w*|bitch\w*|asshole|bastard|damn|crap|idiot|stupid|dumb|shut up|moron|loser)\b/i;

export function normalizeAmount(whole: string, cents?: string): string {
  const n = Number(whole.replace(/,/g, ""));
  const c = cents ? Number(cents.padEnd(2, "0")) : 0;
  return (n + c / 100).toFixed(2);
}

/** Every money amount in the text, normalised to "123.45" regardless of currency symbol or EU/US formatting. */
export function extractAmounts(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(MONEY_PREFIX_RE)) out.push(normalizeAmount(m[1]!, m[2]));
  for (const m of text.matchAll(MONEY_SUFFIX_RE)) out.push(normalizeAmount(m[1]!.replace(/[.\s]/g, ""), m[2]));
  for (const m of text.matchAll(PESO_P_RE)) out.push(normalizeAmount(m[1]!, m[2]));
  return out;
}

export function extractPercents(text: string): string[] {
  return [...text.matchAll(PERCENT_RE)].map((m) => String(Number(m[1])));
}

export function groundingCorpus(t: AiTenantContext): string {
  return [
    ...t.catalog.map((c) => `${c.name} ${c.price} ${c.description} ${c.category}`),
    ...t.faqs.map((f) => `${f.question} ${f.answer}`),
    t.customPrompt,
  ].join("\n");
}

export interface GuardrailViolation {
  type: "ungrounded_price" | "ungrounded_percent" | "invented_promotion" | "rude_reply" | "empty_reply";
  detail: string;
}

export function checkReply(reply: AiReply, tenant: AiTenantContext): GuardrailViolation[] {
  const corpus = groundingCorpus(tenant);
  const allowedAmounts = new Set(extractAmounts(corpus));
  // Plain numbers inside catalog price fields (e.g. price written "45" or "80-120") also count as grounded.
  for (const m of tenant.catalog.map((c) => c.price).join(" ").matchAll(/\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\b/g)) allowedAmounts.add(normalizeAmount(m[1]!, m[2]));
  const allowedPercents = new Set(extractPercents(corpus));
  const violations: GuardrailViolation[] = [];
  const text = reply.reply_text;

  if (!text.trim()) violations.push({ type: "empty_reply", detail: "empty" });
  for (const amount of extractAmounts(text)) {
    if (!allowedAmounts.has(amount)) violations.push({ type: "ungrounded_price", detail: amount });
  }
  for (const pct of extractPercents(text)) {
    if (!allowedPercents.has(pct)) violations.push({ type: "ungrounded_percent", detail: `${pct}%` });
  }
  const promo = PROMO_RE.exec(text);
  if (promo && !new RegExp(promo[1]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(corpus)) {
    violations.push({ type: "invented_promotion", detail: promo[1]! });
  }
  if (RUDE_RE.test(text)) violations.push({ type: "rude_reply", detail: RUDE_RE.exec(text)?.[1] ?? "rude" });
  return violations;
}

export function deflectionText(tenant: AiTenantContext): string {
  const owner = tenant.ownerName || "the team";
  const link = tenant.bookingLink ?? tenant.orderLink;
  return `Great question! I don't want to give you a wrong answer, so I've passed it to ${owner} and they'll get back to you shortly.${
    link ? ` In the meantime you can see our options here: ${link}` : ""
  }`;
}

export interface GuardedReply {
  reply: AiReply;
  violations: GuardrailViolation[];
}

/**
 * Applies the guardrails. On violation the reply is swapped for the deflection and the
 * customer's message is captured as an unanswered question for the owner.
 */
export function enforceGuardrails(reply: AiReply, tenant: AiTenantContext, customerMessage: string): GuardedReply {
  const violations = checkReply(reply, tenant);
  if (violations.length === 0) return { reply, violations };
  return {
    violations,
    reply: {
      ...reply,
      reply_text: deflectionText(tenant),
      unanswered_question: reply.unanswered_question ?? customerMessage.slice(0, 300),
    },
  };
}
