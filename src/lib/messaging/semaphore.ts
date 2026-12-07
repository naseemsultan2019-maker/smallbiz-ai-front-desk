import { env } from "../env";
import { errorMessage } from "../json";
import type { SendResult } from "./twilio";

/**
 * Semaphore (https://semaphore.co) — Philippine SMS gateway, ~₱0.56 per 160-character text (ex. VAT).
 * ONE-WAY ONLY: messages come from an approved sender name (e.g. "GLOWSALON"), so nobody can reply.
 * We use it for owner alerts to Philippine mobiles, never for customer conversations.
 * API: POST https://api.semaphore.co/api/v4/messages  (apikey, number, message, sendername)
 */

/** "+639171234567" -> "639171234567". Returns null for anything that isn't a Philippine mobile. */
export function toSemaphoreNumber(e164: string | null | undefined): string | null {
  if (!e164) return null;
  const m = /^\+63(9\d{9})$/.exec(e164.trim());
  return m ? `63${m[1]}` : null;
}

/**
 * Semaphore silently drops any message that starts with the word "TEST" (their docs say so),
 * which would make an operator's first real test alert vanish. Prefix such messages so they go out.
 */
export function semaphoreSafeBody(body: string): string {
  return /^\s*test/i.test(body) ? `Msg: ${body.trim()}` : body;
}

export async function sendSemaphoreSms(to: string, body: string, senderName?: string | null, apiKey: string | undefined = env.semaphoreApiKey): Promise<SendResult> {
  if (!apiKey) return { ok: false, error: "SEMAPHORE_API_KEY not configured" };
  const number = toSemaphoreNumber(to);
  if (!number) return { ok: false, error: `Semaphore only sends to Philippine mobiles (+639XXXXXXXXX), got ${to}` };
  const form = new URLSearchParams({ apikey: apiKey, number, message: semaphoreSafeBody(body) });
  const sender = senderName?.trim() || env.semaphoreSenderName;
  if (sender) form.set("sendername", sender);
  try {
    const res = await fetch("https://api.semaphore.co/api/v4/messages", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    const json = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) return { ok: false, error: `Semaphore ${res.status}: ${JSON.stringify(json)?.slice(0, 300) ?? "request failed"}` };
    // Success is an array of message objects; validation errors come back as an object of field -> messages.
    if (Array.isArray(json) && json.length > 0) {
      const first = json[0] as { message_id?: number | string; status?: string };
      if (first.status && /failed|refunded/i.test(first.status)) return { ok: false, error: `Semaphore status ${first.status}` };
      return { ok: true, externalId: first.message_id !== undefined ? `semaphore:${first.message_id}` : undefined };
    }
    return { ok: false, error: `Semaphore rejected the message: ${JSON.stringify(json)?.slice(0, 300)}` };
  } catch (err) {
    return { ok: false, error: `Semaphore request error: ${errorMessage(err)}` };
  }
}
