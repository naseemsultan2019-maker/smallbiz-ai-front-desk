import { errorMessage } from "@/lib/json";
import { handleHttpSmsWebhook } from "@/lib/services/android";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Room for the AI reply that runs after the response on serverless hosts. */
export const maxDuration = 60;

/**
 * httpSMS webhook (Android phone gateway): missed calls, incoming texts, send failures and phone heartbeats.
 * In the httpSMS dashboard -> Settings -> Webhooks: URL = PUBLIC_BASE_URL/api/webhooks/httpsms, set a signing key,
 * and tick message.phone.received, message.call.missed, message.send.failed, message.send.expired,
 * phone.heartbeat.offline and phone.heartbeat.online.
 */
export async function POST(req: Request) {
  try {
    const raw = await req.text();
    const result = await handleHttpSmsWebhook({
      raw,
      authorization: req.headers.get("authorization"),
      eventTypeHeader: req.headers.get("x-event-type"),
    });
    return Response.json({ outcome: result.outcome }, { status: result.status });
  } catch (err) {
    console.error("[httpsms] webhook error", errorMessage(err));
    return Response.json({ outcome: "error" }, { status: 500 });
  }
}
