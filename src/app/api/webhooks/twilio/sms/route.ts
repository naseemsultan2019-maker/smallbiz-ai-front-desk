import { errorMessage } from "@/lib/json";
import { runInBackground } from "@/lib/background";
import { twiml } from "@/lib/messaging/twilio";
import { handleInboundSms } from "@/lib/services/sms";
import { parseTwilioRequest } from "@/lib/webhooks/twilio-request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Room for the AI reply that runs after the response on serverless hosts. */
export const maxDuration = 60;

/**
 * Inbound SMS webhook ("A message comes in"). Replies are sent through the REST API
 * (so every message is logged with its delivery status); the TwiML response is empty.
 * Always returns 200 to Twilio after a valid signature, even on internal errors,
 * so Twilio doesn't retry and double-process.
 */
export async function POST(req: Request) {
  let parsed;
  try {
    parsed = await parseTwilioRequest(req);
  } catch (err) {
    console.error("[sms] could not parse request", errorMessage(err));
    return twiml();
  }
  if (!parsed.signatureOk) return new Response("Invalid signature", { status: 403 });
  const { params, tenant } = parsed;
  if (!tenant || !tenant.active) {
    console.warn(`[sms] no active tenant for number ${params.To}`);
    return twiml();
  }
  try {
    await handleInboundSms({
      tenant,
      from: params.From ?? "",
      body: params.Body ?? "",
      messageSid: params.MessageSid ?? params.SmsSid ?? null,
      numMedia: Number(params.NumMedia ?? "0") || 0,
      defer: (task) => runInBackground("twilio reply", task),
    });
  } catch (err) {
    console.error(`[sms] handler error for tenant ${tenant.slug}`, errorMessage(err));
  }
  return twiml();
}
