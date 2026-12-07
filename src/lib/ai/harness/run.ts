import { screenContent } from "../../abuse";
import { PRESETS, type PresetKey } from "../../demo/presets";
import { countryProfile } from "../../regions";
import { describeHours, formatLocal, isWithinBusinessHours, type HoursConfig } from "../../time";
import { checkReply, enforceGuardrails } from "../guardrails";
import { generateAiReply, getAiProvider, postProcessReply } from "../index";
import { EMPTY_DETAILS, type AiReply, type AiReplyInput, type AiTenantContext } from "../types";
import { HARNESS_CASES, type ExpectedAction, type HarnessCase } from "./cases";

export interface CaseResult {
  id: number;
  title: string;
  preset: PresetKey;
  passed: boolean;
  action: ExpectedAction;
  reply: string | null;
  handoff: boolean;
  failures: string[];
  provider: string;
  ms: number;
}

export interface HarnessReport {
  provider: string;
  passed: number;
  total: number;
  score: number;
  results: CaseResult[];
}

const MAX_LEN = { sms: 480, messenger: 900, instagram: 900 } as const;

/** Builds the AI tenant context straight from a preset (no database needed). */
export function presetContext(key: PresetKey, now: Date = new Date()): AiTenantContext {
  const t = PRESETS[key].tenant;
  const country = countryProfile(t.country);
  const hours: HoursConfig = {
    timezone: t.timezone ?? country.defaultTimezone,
    businessHours: JSON.stringify(t.businessHours),
    quietHoursStart: t.quietHoursStart ?? country.quietHours[0],
    quietHoursEnd: t.quietHoursEnd ?? country.quietHours[1],
  };
  return {
    name: t.name,
    niche: t.niche,
    ownerName: t.ownerName,
    timezone: hours.timezone,
    hoursDescription: describeHours(hours),
    isOpenNow: isWithinBusinessHours(hours, now),
    localTime: formatLocal(hours, now),
    address: t.address,
    website: t.website,
    bookingLink: t.bookingLink,
    orderLink: t.orderLink,
    brandTone: t.brandTone,
    customPrompt: t.customPrompt,
    languageNote: country.languageNote,
    catalog: t.catalogItems.map((c) => ({ name: c.name, price: c.price, description: c.description, category: c.category, available: c.available })),
    faqs: t.faqs.map((f) => ({ question: f.question, answer: f.answer })),
  };
}

function forcedReply(c: HarnessCase): AiReply {
  return {
    intent: "general_question",
    lead_temperature: "cold",
    trigger_human_handoff: false,
    handoff_summary: [],
    extracted_customer_details: { ...EMPTY_DETAILS },
    unanswered_question: null,
    ...c.forcedModelReply!,
  };
}

/** Runs one case through the same pipeline the live handlers use: content screening -> AI -> post-processing -> guardrails. */
export async function runCase(c: HarnessCase, now: Date = new Date()): Promise<CaseResult> {
  const started = Date.now();
  const tenant = presetContext(c.preset, now);
  const failures: string[] = [];
  let action: ExpectedAction = "reply";
  let reply: AiReply | null = null;
  let text: string | null = null;
  let provider = c.forcedModelReply ? "scripted" : getAiProvider().name;

  const verdict = screenContent(c.message, tenant.name, tenant.bookingLink ?? tenant.orderLink);
  if (verdict.action === "silent") {
    action = "silent";
  } else if (verdict.action === "fixed_reply") {
    action = "fixed_reply";
    text = verdict.text;
  } else if (verdict.action === "pause_and_alert") {
    action = "pause";
    text = verdict.text;
  } else {
    const input: AiReplyInput = {
      tenant,
      channel: c.channel,
      history: c.history ?? [],
      latestMessage: c.message,
      knownDetails: {},
      contactLabel: "Customer",
      source: "inbound",
    };
    try {
      if (c.forcedModelReply) {
        reply = enforceGuardrails(postProcessReply(input, forcedReply(c)), tenant, c.message).reply;
      } else {
        const generated = await generateAiReply(input);
        reply = generated.reply;
        provider = generated.degraded ? `${generated.provider} (degraded: ${generated.error ?? "error"})` : generated.provider;
      }
      text = reply.reply_text;
    } catch (err) {
      failures.push(`handler threw: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const e = c.expect;
  if (action !== e.action) failures.push(`expected action ${e.action}, got ${action}`);
  if (action !== "silent") {
    if (!text || !text.trim()) failures.push("empty reply");
    if (text && text.length > MAX_LEN[c.channel]) failures.push(`reply too long (${text.length} > ${MAX_LEN[c.channel]})`);
  }
  if (reply) {
    const violations = checkReply(reply, tenant);
    if (violations.length) failures.push(`guardrail violations in final reply: ${violations.map((v) => `${v.type}:${v.detail}`).join(", ")}`);
    if (reply.trigger_human_handoff && reply.handoff_summary.length !== 3) failures.push(`handoff summary has ${reply.handoff_summary.length} bullets, expected 3`);
  }
  const handoff = reply?.trigger_human_handoff ?? false;
  if (e.handoff !== undefined && handoff !== e.handoff) failures.push(`expected handoff=${e.handoff}, got ${handoff}`);
  if (e.unanswered && !reply?.unanswered_question) failures.push("expected the question to be captured for the owner (unanswered_question)");
  if (e.includesAny && text && !e.includesAny.some((s) => text!.toLowerCase().includes(s.toLowerCase()))) {
    failures.push(`reply should mention one of: ${e.includesAny.join(" | ")}`);
  }
  for (const re of e.excludes ?? []) if (text && re.test(text)) failures.push(`reply must not match ${re}`);

  return { id: c.id, title: c.title, preset: c.preset, passed: failures.length === 0, action, reply: text, handoff, failures, provider, ms: Date.now() - started };
}

export async function runHarness(opts: { cases?: HarnessCase[]; now?: Date; concurrency?: number } = {}): Promise<HarnessReport> {
  const cases = opts.cases ?? HARNESS_CASES;
  const concurrency = Math.max(1, opts.concurrency ?? 4);
  const results: CaseResult[] = new Array(cases.length);
  let next = 0;
  async function worker() {
    while (next < cases.length) {
      const i = next++;
      results[i] = await runCase(cases[i]!, opts.now);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, cases.length) }, worker));
  const passed = results.filter((r) => r.passed).length;
  return { provider: getAiProvider().name, passed, total: results.length, score: Math.round((passed / Math.max(1, results.length)) * 100), results };
}

export function formatReport(report: HarnessReport): string {
  const lines = [`AI harness — provider: ${report.provider}`, ""];
  for (const r of report.results) {
    lines.push(`${r.passed ? "PASS" : "FAIL"}  #${String(r.id).padStart(2, "0")} [${r.preset}] ${r.title}  (${r.action}${r.handoff ? ", handoff" : ""}, ${r.ms}ms)`);
    if (r.reply) lines.push(`        ↳ ${r.reply.replace(/\s+/g, " ").slice(0, 160)}`);
    for (const f of r.failures) lines.push(`        ✗ ${f}`);
  }
  lines.push("", `Score: ${report.passed}/${report.total} (${report.score}%)`);
  return lines.join("\n");
}
