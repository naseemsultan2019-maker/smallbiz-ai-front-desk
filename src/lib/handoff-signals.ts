/**
 * Rule-based safety net for human handoff. Runs alongside the AI's own
 * `trigger_human_handoff` decision so a handoff is never missed when the model
 * under-reacts (or when running on the offline fallback responder).
 */
export type HandoffReason = "human_request" | "angry_customer" | "ready_to_buy";

const HUMAN_PATTERNS = [
  /\b(real|actual|live)\s+(person|human|agent)\b/i,
  /\b(talk|speak|chat)\s+(to|with)\s+(a\s+)?(human|person|someone|owner|manager|staff|agent)\b/i,
  /\bare\s+you\s+(a\s+)?(bot|robot|ai|real)\b/i,
  /\b(call|ring)\s+me\b/i,
  /\bcan\s+(someone|somebody|you)\s+call\b/i,
  /\bowner\b/i,
  /\bmanager\b/i,
];

const ANGRY_PATTERNS = [
  /\b(ridiculous|unacceptable|terrible|horrible|awful|worst|furious|angry|pissed|scam|rip[\s-]?off|disgusting)\b/i,
  /\b(refund|chargeback|lawyer|sue|report you|bbb|complaint)\b/i,
  /\b(f+u+c+k+|sh[i1]t|wtf|damn|crap)\b/i,
  /\bnever\s+(again|coming back|ordering again)\b/i,
];

const BUY_PATTERNS = [
  /\b(i('|’)?ll|i\s+will|i\s+want\s+to|i('|’)?d\s+like\s+to|ready\s+to|let('|’)?s)\s+(take|buy|order|book|purchase|schedule|get|do)\b/i,
  /\bhow\s+(do|can)\s+i\s+(pay|order|book|buy|purchase)\b/i,
  /\b(book|schedule)\s+(me|it|an?\s+appointment)\b/i,
  /\b(deposit|invoice|venmo|zelle|cash\s*app|paypal|send\s+(me\s+)?(the\s+)?(payment|invoice))\b/i,
  /\b(sold|i('|’)?ll\s+take\s+it|take\s+it|want\s+it|add\s+to\s+(my\s+)?order|place\s+an?\s+order)\b/i,
  /\b(come\s+out|send\s+someone)\s+(today|tomorrow|asap|this\s+week)\b/i,
];

function isShouting(text: string): boolean {
  const letters = text.replace(/[^A-Za-z]/g, "");
  return letters.length >= 12 && letters === letters.toUpperCase() && /!{2,}/.test(text);
}

export function detectHandoffSignals(text: string): HandoffReason | null {
  if (ANGRY_PATTERNS.some((p) => p.test(text)) || isShouting(text)) return "angry_customer";
  if (HUMAN_PATTERNS.some((p) => p.test(text))) return "human_request";
  if (BUY_PATTERNS.some((p) => p.test(text))) return "ready_to_buy";
  return null;
}

export const HANDOFF_REASON_LABEL: Record<HandoffReason | "ai_decision", string> = {
  human_request: "Customer asked for a person",
  angry_customer: "Upset customer, needs a human touch",
  ready_to_buy: "Ready to buy / book",
  ai_decision: "AI flagged for owner follow-up",
};
