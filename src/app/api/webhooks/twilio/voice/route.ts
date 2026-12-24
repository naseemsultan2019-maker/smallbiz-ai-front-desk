import { env } from "@/lib/env";
import { errorMessage } from "@/lib/json";
import { escapeXml, twiml } from "@/lib/messaging/twilio";
import { processMissedCall, routeIncomingCall } from "@/lib/services/sms";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/phone";
import { parseTwilioRequest } from "@/lib/webhooks/twilio-request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Incoming call webhook (configure as the number's "A call comes in" URL).
 * During business hours the call rings the owner's forwarding phone; if nobody answers,
 * Twilio calls the <Dial action> (status route) which triggers the text-back.
 * After hours (or with no forwarding number) the caller hears a short message and is texted immediately.
 */
export async function POST(req: Request) {
  let parsed;
  try {
    parsed = await parseTwilioRequest(req);
  } catch (err) {
    console.error("[voice] could not parse request", errorMessage(err));
    return twiml("<Say>Sorry, we could not take your call right now.</Say><Hangup/>");
  }
  if (!parsed.signatureOk) return new Response("Invalid signature", { status: 403 });
  const { params, tenant } = parsed;
  if (!tenant || !tenant.active) {
    console.warn(`[voice] no active tenant for number ${params.To}`);
    return twiml("<Say>Thanks for calling. Please try again later.</Say><Hangup/>");
  }

  const callSid = params.CallSid ?? `unknown-${Date.now()}`;
  const from = params.From ?? "";
  try {
    await prisma.callEvent.upsert({
      where: { callSid },
      create: { tenantId: tenant.id, callSid, fromPhone: normalizePhone(from, tenant.country) ?? from, toPhone: params.To ?? "", status: "ringing" },
      update: {},
    });
    // With conditional forwarding the caller has ALREADY rung the owner's line. Dialling that same line again would
    // forward straight back here and loop, so go to the text-back.
    const forwardedFrom = normalizePhone(params.ForwardedFrom, tenant.country);
    const alreadyRang = forwardedFrom !== null && forwardedFrom === normalizePhone(tenant.forwardingNumber, tenant.country);
    const planned = routeIncomingCall(tenant);
    const route = planned.action === "dial" && alreadyRang ? ({ action: "textback", reason: "no-answer" } as const) : planned;
    const name = escapeXml(tenant.name);
    if (route.action === "dial") {
      const action = escapeXml(`${env.publicBaseUrl}/api/webhooks/twilio/voice/status`);
      return twiml(
        `<Dial timeout="${tenant.ringTimeoutSeconds}" action="${action}" method="POST" answerOnBridge="true"><Number>${escapeXml(route.number)}</Number></Dial>`,
      );
    }
    const texted = tenant.missedCallEnabled && (await processMissedCall({ tenant, callSid, from, to: params.To ?? "", reason: route.reason })).sent;
    const opening = route.reason === "after-hours" ? "We're closed right now" : "We can't pick up right now";
    // Only promise a text that was really sent (hidden numbers, opt-outs and repeat callers don't get one).
    const msg = texted
      ? `Thanks for calling ${name}. ${opening}, but we've just sent you a text message so we can help you right away. Goodbye!`
      : `Thanks for calling ${name}. ${opening}. Please send a text message to this number and we'll help you. Goodbye!`;
    return twiml(`<Say>${msg}</Say><Hangup/>`);
  } catch (err) {
    console.error("[voice] handler error", errorMessage(err));
    return twiml(`<Say>Thanks for calling ${escapeXml(tenant.name)}. Please send us a text message and we'll help right away.</Say><Hangup/>`);
  }
}
