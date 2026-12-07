import { env } from "../env";
import { errorMessage } from "../json";
import type { SendResult } from "./twilio";

/** Sends a transactional email through Resend's REST API (https://resend.com/docs/api-reference/emails/send-email). */
export async function sendEmail(to: string, subject: string, text: string, html?: string): Promise<SendResult> {
  const apiKey = env.resendApiKey;
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY not configured" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env.alertEmailFrom, to: [to], subject, text, ...(html ? { html } : {}) }),
      signal: AbortSignal.timeout(15000),
    });
    const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) return { ok: false, error: `Resend ${res.status}: ${json.message ?? "request failed"}` };
    return { ok: true, externalId: json.id };
  } catch (err) {
    return { ok: false, error: `Resend request error: ${errorMessage(err)}` };
  }
}
