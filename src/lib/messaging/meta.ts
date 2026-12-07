import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../env";
import { errorMessage } from "../json";
import type { SendResult } from "./twilio";

/** Validates Meta's X-Hub-Signature-256 header ("sha256=<hex hmac of raw body using the app secret>"). */
export function verifyMetaSignature(appSecret: string, rawBody: string, header: string | null): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = Buffer.from(computeMetaSignature(appSecret, rawBody));
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function computeMetaSignature(appSecret: string, rawBody: string): string {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf-8").digest("hex")}`;
}

async function graphPost(path: string, accessToken: string, body: Record<string, unknown>): Promise<SendResult> {
  try {
    const res = await fetch(`https://graph.facebook.com/${env.metaGraphVersion}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const json = (await res.json().catch(() => ({}))) as {
      message_id?: string;
      id?: string;
      error?: { message?: string; code?: number; error_subcode?: number };
    };
    if (!res.ok || json.error) {
      const e = json.error;
      return { ok: false, error: `Meta ${res.status}${e?.code ? ` (${e.code}${e.error_subcode ? `/${e.error_subcode}` : ""})` : ""}: ${e?.message ?? "request failed"}` };
    }
    return { ok: true, externalId: json.message_id ?? json.id };
  } catch (err) {
    return { ok: false, error: `Meta request error: ${errorMessage(err)}` };
  }
}

/** Standard-window DM reply via the Send API (works for Messenger PSIDs and Instagram IGSIDs with a Page token). */
export function sendMetaDm(accessToken: string, recipientId: string, text: string): Promise<SendResult> {
  return graphPost("me/messages", accessToken, {
    recipient: { id: recipientId },
    messaging_type: "RESPONSE",
    message: { text },
  });
}

/** Private Reply: one DM in response to a comment, addressed by comment id (allowed within 7 days of the comment). */
export function sendPrivateReply(accessToken: string, commentId: string, text: string): Promise<SendResult> {
  return graphPost("me/messages", accessToken, { recipient: { comment_id: commentId }, message: { text } });
}

/** Public reply under a comment. Facebook uses /{comment-id}/comments, Instagram uses /{comment-id}/replies. */
export function replyToComment(accessToken: string, platform: "facebook" | "instagram", commentId: string, text: string): Promise<SendResult> {
  return platform === "instagram"
    ? graphPost(`${encodeURIComponent(commentId)}/replies`, accessToken, { message: text })
    : graphPost(`${encodeURIComponent(commentId)}/comments`, accessToken, { message: text });
}

export const META_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Meta standard messaging window: free-form messages are allowed only within 24h of the user's last message. */
export function isWithinMetaWindow(lastCustomerMessageAt: Date | null | undefined, now: Date = new Date()): boolean {
  if (!lastCustomerMessageAt) return false;
  return now.getTime() - lastCustomerMessageAt.getTime() < META_WINDOW_MS;
}
