import { prisma } from "@/lib/db";
import { errorMessage } from "@/lib/json";
import { loadTenant } from "@/lib/services/conversation";
import { markAlertUndelivered, markMessageUndelivered } from "@/lib/services/delivery";
import { parseTwilioRequest } from "@/lib/webhooks/twilio-request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Twilio StatusCallback for every text and owner alert we send. Twilio answers "accepted" first; a carrier refusal
 * (30034 unregistered US number, 30003 unreachable, 63016 WhatsApp template needed...) only shows up here.
 * The URL (set automatically) carries ?message=<id> or ?alert=<id>&channel=<sms|whatsapp>, covered by Twilio's signature.
 */
export async function POST(req: Request) {
  const query = new URL(req.url).searchParams;
  const messageId = query.get("message");
  const alertId = query.get("alert");
  try {
    const parsed = await parseTwilioRequest(req, async () => {
      const row = messageId
        ? await prisma.message.findUnique({ where: { id: messageId }, select: { tenantId: true } })
        : alertId
          ? await prisma.handoffAlert.findUnique({ where: { id: alertId }, select: { tenantId: true } })
          : null;
      return row ? loadTenant({ id: row.tenantId }) : null;
    });
    if (!parsed.signatureOk) return new Response("Invalid signature", { status: 403 });
    const { params, tenant } = parsed;
    const status = (params.MessageStatus ?? params.SmsStatus ?? "").toLowerCase();
    if (!tenant || (status !== "failed" && status !== "undelivered")) return new Response(null, { status: 204 });
    const error = `Twilio ${status}${params.ErrorCode ? ` (${params.ErrorCode})` : ""}`;
    if (messageId) await markMessageUndelivered(messageId, error);
    else if (alertId) await markAlertUndelivered(tenant, alertId, query.get("channel") ?? "sms", error);
    return new Response(null, { status: 204 });
  } catch (err) {
    console.error("[twilio-status] handler error", errorMessage(err));
    return new Response(null, { status: 204 });
  }
}
