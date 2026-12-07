import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../env";
import { errorMessage } from "../json";
import type { SendResult } from "./twilio";

/**
 * httpSMS (https://httpsms.com) turns an Android phone + its SIM into an SMS gateway.
 * Used for the Philippines (and any client who prefers their own number): the client's shop phone
 * reports missed calls and incoming texts to us by webhook, and our replies go out from the same SIM,
 * so customers see the number they called and can reply or call back normally.
 *
 * Docs: https://docs.httpsms.com (send: POST /v1/messages/send with x-api-key;
 * webhooks: CloudEvents JSON, "Authorization: Bearer <JWT HS256 signed with your signing key>",
 * X-Event-Type = message.phone.received | message.call.missed | message.phone.sent |
 * message.phone.delivered | message.send.failed | message.send.expired | phone.heartbeat.offline | phone.heartbeat.online)
 */

export const HTTPSMS_EXTERNAL_PREFIX = "httpsms:";
export const HTTPSMS_CALL_PREFIX = "httpsms-call:";

export type HttpSmsEventType =
  | "message.phone.received"
  | "message.call.missed"
  | "message.phone.sent"
  | "message.phone.delivered"
  | "message.send.failed"
  | "message.send.expired"
  | "phone.heartbeat.offline"
  | "phone.heartbeat.online";

export interface HttpSmsEventData {
  /** The other party: the customer's number (may be empty, "Unknown" or a short code / alphanumeric sender). */
  contact?: string;
  /** The SIM in the client's phone, i.e. the client's business number. */
  owner?: string;
  content?: string;
  message_id?: string;
  id?: string;
  sim?: string;
  timestamp?: string;
  user_id?: string;
  phone_id?: string;
  error_message?: string;
  failure_reason?: string;
  reason?: string;
}

export interface HttpSmsEvent {
  id?: string;
  type?: string;
  source?: string;
  time?: string;
  data?: HttpSmsEventData;
}

function base64UrlDecode(part: string): Buffer {
  const pad = part.length % 4 === 0 ? "" : "=".repeat(4 - (part.length % 4));
  return Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

function base64UrlEncode(buf: Buffer): string {
  return buf.toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** Creates an HS256 JWT (used by tests and by anyone simulating httpSMS locally). */
export function signHttpSmsJwt(signingKey: string, claims: Record<string, unknown> = {}): string {
  const header = base64UrlEncode(Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const now = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncode(Buffer.from(JSON.stringify({ iss: "api.httpsms.com", iat: now, nbf: now, exp: now + 600, ...claims })));
  const sig = base64UrlEncode(createHmac("sha256", signingKey).update(`${header}.${payload}`).digest());
  return `${header}.${payload}.${sig}`;
}

/**
 * Verifies the "Authorization: Bearer <jwt>" header httpSMS sends with every webhook.
 * Only HS256 is accepted (blocks "alg":"none" and algorithm-confusion tricks). exp/nbf are checked
 * with 120 s of leeway for clock skew between the phone's server and ours.
 */
export function verifyHttpSmsJwt(authorization: string | null, signingKey: string, nowMs: number = Date.now()): boolean {
  if (!authorization || !signingKey) return false;
  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => !p)) return false;
  const [h, p, s] = parts as [string, string, string];
  let header: { alg?: string };
  let payload: { exp?: number; nbf?: number };
  try {
    header = JSON.parse(base64UrlDecode(h).toString("utf8")) as { alg?: string };
    payload = JSON.parse(base64UrlDecode(p).toString("utf8")) as { exp?: number; nbf?: number };
  } catch {
    return false;
  }
  if (header.alg !== "HS256") return false;
  const expected = createHmac("sha256", signingKey).update(`${h}.${p}`).digest();
  const given = base64UrlDecode(s);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  const nowSec = Math.floor(nowMs / 1000);
  const leeway = 120;
  if (typeof payload.exp === "number" && nowSec > payload.exp + leeway) return false;
  if (typeof payload.nbf === "number" && nowSec + leeway < payload.nbf) return false;
  return true;
}

/** Sends an SMS from the client's Android phone through the httpSMS API. */
export async function sendHttpSms(apiKey: string, from: string, to: string, content: string, requestId?: string): Promise<SendResult> {
  try {
    const res = await fetch(`${env.httpsmsApiBase}/v1/messages/send`, {
      method: "POST",
      headers: { "x-api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ from, to, content, ...(requestId ? { request_id: requestId.slice(0, 255) } : {}) }),
      signal: AbortSignal.timeout(15000),
    });
    const json = (await res.json().catch(() => ({}))) as { data?: { id?: string }; message?: string; status?: string };
    if (!res.ok) return { ok: false, error: `httpSMS ${res.status}: ${json.message ?? "request failed"}` };
    const id = json.data?.id;
    return { ok: true, externalId: id ? `${HTTPSMS_EXTERNAL_PREFIX}${id}` : undefined };
  } catch (err) {
    return { ok: false, error: `httpSMS request error: ${errorMessage(err)}` };
  }
}
