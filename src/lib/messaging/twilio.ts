import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../env";
import { errorMessage } from "../json";

/**
 * Twilio request validation (https://www.twilio.com/docs/usage/security#validating-requests):
 * HMAC-SHA1 over the full public URL + each POST param (sorted by key) concatenated as key+value,
 * base64 encoded, compared with the X-Twilio-Signature header.
 */
export function computeTwilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + (params[key] ?? ""), url);
  return createHmac("sha1", authToken).update(Buffer.from(data, "utf-8")).digest("base64");
}

export function validateTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
  signature: string | null,
): boolean {
  if (!signature) return false;
  const expected = Buffer.from(computeTwilioSignature(authToken, url, params));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function parseFormBody(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(raw)) out[k] = v;
  return out;
}

export function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

export function twiml(inner = ""): Response {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`, {
    status: 200,
    headers: { "Content-Type": "text/xml; charset=utf-8" },
  });
}

export interface TwilioCredentials {
  accountSid: string;
  authToken: string;
}

export function resolveTwilioCredentials(tenant?: { twilioAccountSid: string | null; twilioAuthToken: string | null } | null): TwilioCredentials | null {
  const accountSid = tenant?.twilioAccountSid || env.twilioAccountSid;
  const authToken = tenant?.twilioAuthToken || env.twilioAuthToken;
  return accountSid && authToken ? { accountSid, authToken } : null;
}

export interface SendResult {
  ok: boolean;
  externalId?: string;
  error?: string;
}

/**
 * Twilio accepts a text first and only finds out later that a carrier refused it (e.g. 30034, unregistered US number),
 * so every send asks for a status callback. `query` says which record it belongs to: "message=<id>" or "alert=<id>&channel=sms".
 * Twilio rejects non-public callback URLs, so none is sent from a local http:// install.
 */
export function twilioStatusCallback(query: string): string | undefined {
  return env.publicBaseUrl.startsWith("https://") ? `${env.publicBaseUrl}/api/webhooks/twilio/message-status?${query}` : undefined;
}

/** Sends an SMS or WhatsApp message through the Twilio REST API. */
export async function sendTwilioMessage(
  creds: TwilioCredentials,
  from: string,
  to: string,
  body: string,
  statusCallback?: string,
): Promise<SendResult> {
  const form = new URLSearchParams({ From: from, To: to, Body: body });
  if (statusCallback) form.set("StatusCallback", statusCallback);
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(creds.accountSid)}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${creds.accountSid}:${creds.authToken}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form,
      signal: AbortSignal.timeout(10000),
    });
    const json = (await res.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
    if (!res.ok) return { ok: false, error: `Twilio ${res.status}${json.code ? ` (${json.code})` : ""}: ${json.message ?? "request failed"}` };
    return { ok: true, externalId: json.sid };
  } catch (err) {
    return { ok: false, error: `Twilio request error: ${errorMessage(err)}` };
  }
}
