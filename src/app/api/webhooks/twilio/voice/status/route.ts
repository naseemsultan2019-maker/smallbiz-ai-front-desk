import { errorMessage } from "@/lib/json";
import { escapeXml, twiml } from "@/lib/messaging/twilio";
import { prisma } from "@/lib/db";
import { MISSED_STATUSES, processMissedCall, type MissedReason } from "@/lib/services/sms";
import { parseTwilioRequest } from "@/lib/webhooks/twilio-request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * <Dial action> callback (and/or the call StatusCallback). A DialCallStatus of
 * no-answer / busy / failed / canceled means the owner didn't pick up -> text-back.
 */
export async function POST(req: Request) {
  let parsed;
  try {
    parsed = await parseTwilioRequest(req);
  } catch (err) {
    console.error("[voice-status] could not parse request", errorMessage(err));
    return twiml("<Hangup/>");
  }
  if (!parsed.signatureOk) return new Response("Invalid signature", { status: 403 });
  const { params, tenant } = parsed;
  if (!tenant) return twiml("<Hangup/>");

  const callSid = params.CallSid ?? "";
  const dialStatus = (params.DialCallStatus ?? "").toLowerCase();
  const callStatus = (params.CallStatus ?? "").toLowerCase();
  const status = dialStatus || callStatus;

  try {
    if (MISSED_STATUSES.has(status) && callSid) {
      let texted = false;
      if (tenant.missedCallEnabled) {
        texted = (await processMissedCall({ tenant, callSid, from: params.From ?? "", to: params.To ?? "", reason: status as MissedReason })).sent;
      } else {
        await prisma.callEvent.upsert({
          where: { callSid },
          create: { tenantId: tenant.id, callSid, fromPhone: params.From ?? "", toPhone: params.To ?? "", status, missed: true, reason: status, skipped: "disabled" },
          update: { status, missed: true, reason: status },
        });
      }
      return twiml(
        dialStatus
          ? `<Say>Sorry we missed you at ${escapeXml(tenant.name)}. ${texted ? "We've just sent you a text message so we can help right away." : "Please send a text message to this number and we'll help you."} Goodbye!</Say><Hangup/>`
          : "",
      );
    }
    if (callSid && status) {
      await prisma.callEvent.updateMany({ where: { callSid, missed: false }, data: { status } });
    }
    return twiml(dialStatus ? "<Hangup/>" : "");
  } catch (err) {
    console.error("[voice-status] handler error", errorMessage(err));
    return twiml("<Hangup/>");
  }
}
