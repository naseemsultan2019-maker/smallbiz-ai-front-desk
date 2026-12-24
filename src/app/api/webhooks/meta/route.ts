import { env } from "@/lib/env";
import { errorMessage } from "@/lib/json";
import { verifyMetaSignature } from "@/lib/messaging/meta";
import { handleMetaWebhook, type MetaWebhookPayload } from "@/lib/services/meta";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Room for the AI reply that runs after the response on serverless hosts. */
export const maxDuration = 60;

/** Webhook verification handshake (Meta App Dashboard -> Webhooks -> Verify and save). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  if (mode === "subscribe" && env.metaVerifyToken && token === env.metaVerifyToken && challenge) {
    return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new Response("Forbidden", { status: 403 });
}

/** Messenger + Instagram messaging and feed/comments events. */
export async function POST(req: Request) {
  const raw = await req.text();
  const secret = env.metaAppSecret;
  if (secret) {
    if (!verifyMetaSignature(secret, raw, req.headers.get("x-hub-signature-256"))) return new Response("Invalid signature", { status: 403 });
  } else if (process.env.NODE_ENV === "production") {
    console.error("[meta] META_APP_SECRET not set; rejecting webhook");
    return new Response("Webhook secret not configured", { status: 500 });
  }

  let payload: MetaWebhookPayload;
  try {
    payload = JSON.parse(raw) as MetaWebhookPayload;
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }
  try {
    const results = await handleMetaWebhook(payload);
    return Response.json({ ok: true, processed: results.length });
  } catch (err) {
    // Acknowledge anyway: Meta disables webhooks that keep failing; errors are logged per event.
    console.error("[meta] webhook processing error", errorMessage(err));
    return Response.json({ ok: false });
  }
}
