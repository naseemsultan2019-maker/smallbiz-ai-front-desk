import { env } from "../env";
import { errorMessage } from "../json";
import { detectHandoffSignals } from "../handoff-signals";
import { AnthropicProvider } from "./providers/anthropic";
import { FallbackProvider, fallbackReply, fallbackStructureCatalog } from "./providers/fallback";
import { OpenAIProvider } from "./providers/openai";
import { enforceGuardrails, type GuardrailViolation } from "./guardrails";
import type { AiProvider, AiReply, AiReplyInput, Channel, StructuredCatalog } from "./types";

export * from "./types";

let override: AiProvider | null = null;

/** Allows tests (or a future per-tenant setting) to inject a provider. */
export function setAiProviderOverride(provider: AiProvider | null): void {
  override = provider;
}

export function getAiProvider(): AiProvider {
  if (override) return override;
  const name = env.aiProvider;
  if (name === "anthropic" && env.anthropicApiKey) return new AnthropicProvider(env.anthropicApiKey);
  if (name === "openai" && env.openaiApiKey) return new OpenAIProvider(env.openaiApiKey);
  return new FallbackProvider();
}

const MAX_LEN: Record<Channel, number> = { sms: 480, messenger: 900, instagram: 900 };

function clamp(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return (lastStop > max * 0.5 ? cut.slice(0, lastStop + 1) : cut) + (lastStop > max * 0.5 ? "" : "…");
}

/** Enforces invariants on any provider output: non-empty reply, length limit, 3-bullet handoff summary, rule-based handoff safety net. */
export function postProcessReply(input: AiReplyInput, reply: AiReply): AiReply {
  const ruleReason = detectHandoffSignals(input.latestMessage);
  const trigger = reply.trigger_human_handoff || ruleReason !== null;
  let summary = reply.handoff_summary.map((s) => s.replace(/^[\s•\-*]+/, "").trim()).filter(Boolean);
  if (trigger && summary.length < 3) {
    const fb = fallbackReply(input).handoff_summary;
    const generated = fb.length ? fb : [`${input.contactLabel} needs a follow-up`, `Said: "${input.latestMessage.slice(0, 90)}"`, "Reach out now"];
    summary = [...summary, ...generated].slice(0, 3);
  }
  const replyText = reply.reply_text.trim() || fallbackReply(input).reply_text;
  return {
    ...reply,
    unanswered_question: reply.unanswered_question?.trim() ? reply.unanswered_question.trim() : null,
    reply_text: clamp(replyText, MAX_LEN[input.channel]),
    trigger_human_handoff: trigger,
    lead_temperature: ruleReason === "ready_to_buy" ? "hot" : reply.lead_temperature,
    handoff_summary: trigger ? summary.slice(0, 3) : [],
  };
}

export interface GeneratedReply {
  reply: AiReply;
  provider: AiProvider["name"];
  degraded: boolean;
  violations: GuardrailViolation[];
  error?: string;
}

/** Calls the configured provider; on any failure degrades to the deterministic responder so customers always get an answer. */
export async function generateAiReply(input: AiReplyInput): Promise<GeneratedReply> {
  const provider = getAiProvider();
  try {
    const raw = await provider.generateReply(input);
    const guarded = enforceGuardrails(postProcessReply(input, raw), input.tenant, input.latestMessage);
    if (guarded.violations.length) console.warn(`[ai] guardrail replaced ${provider.name} reply:`, guarded.violations.map((v) => `${v.type}=${v.detail}`).join(", "));
    return { reply: guarded.reply, provider: provider.name, degraded: false, violations: guarded.violations };
  } catch (err) {
    console.error(`[ai] ${provider.name} failed, using fallback responder:`, errorMessage(err));
    const guarded = enforceGuardrails(postProcessReply(input, fallbackReply(input)), input.tenant, input.latestMessage);
    return { reply: guarded.reply, provider: "fallback", degraded: true, violations: guarded.violations, error: errorMessage(err) };
  }
}

export async function structureCatalogText(raw: string): Promise<{ data: StructuredCatalog; provider: AiProvider["name"]; error?: string }> {
  const provider = getAiProvider();
  try {
    return { data: await provider.structureCatalog(raw), provider: provider.name };
  } catch (err) {
    console.error(`[ai] ${provider.name} catalog structuring failed, using parser:`, errorMessage(err));
    return { data: fallbackStructureCatalog(raw), provider: "fallback", error: errorMessage(err) };
  }
}
