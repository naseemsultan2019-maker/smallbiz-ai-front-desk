import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { handle, jsonError } from "@/lib/http";
import { isOptedOut } from "@/lib/compliance";
import { sendHttpSms } from "@/lib/messaging/httpsms";
import { resolveTwilioCredentials, sendTwilioMessage } from "@/lib/messaging/twilio";
import { normalizePhone } from "@/lib/phone";
import { loadTenant } from "@/lib/services/conversation";
import { parseAlertChannels, sendToOwner } from "@/lib/services/handoff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const body = z.discriminatedUnion("kind", [z.object({ kind: z.literal("alert") }), z.object({ kind: z.literal("text"), to: z.string().trim().min(5).max(30) })]);

/** Setup check buttons: a real test alert to the owner, or a real text to a number the operator types. */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const input = body.parse(await req.json());
  const tenant = await loadTenant({ id });
  if (!tenant) return jsonError(404, "Client not found");
  if (tenant.isDemo) return jsonError(400, "This is a demo client, so nothing is really sent. Turn off sandbox mode first.");
  if (env.dryRunOutbound) return jsonError(400, "DRY_RUN_OUTBOUND is on, so nothing is really sent.");

  if (input.kind === "alert") {
    const text = `Hi${tenant.ownerName ? ` ${tenant.ownerName}` : ""}! This is a check that alerts from ${tenant.name}'s AI front desk reach you. When a customer is ready to buy, you'll get a message like this.`;
    const result = await sendToOwner(tenant, parseAlertChannels(tenant.alertChannels), { title: `${tenant.name}: alert check`, text, html: `<p>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>` }, { simulated: false });
    if (result.deliveredVia.length === 0) return jsonError(422, result.errors.join("; ") || "No alert channel worked");
    return NextResponse.json({ message: `Sent by ${result.deliveredVia.join(", ")}.${result.errors.length ? ` Failed: ${result.errors.join("; ")}` : ""} Check that it arrived.` });
  }

  const to = normalizePhone(input.to, tenant.country);
  if (!to) return jsonError(400, "That is not a valid phone number");
  if (await isOptedOut(tenant.id, to)) return jsonError(422, "That number opted out (STOP). Text START from it first.");
  const text = `${tenant.name}: this is a setup check from your AI front desk. No need to reply.`;
  let sent;
  if (tenant.smsProvider === "android") {
    if (!tenant.httpsmsApiKey || !tenant.androidPhoneNumber) return jsonError(422, "Add the shop phone number and httpSMS API key first");
    if (to === tenant.androidPhoneNumber) return jsonError(400, "That is the shop phone itself. Use another phone's number.");
    sent = await sendHttpSms(tenant.httpsmsApiKey, tenant.androidPhoneNumber, to, text);
  } else {
    const creds = resolveTwilioCredentials(tenant);
    if (!creds || !tenant.twilioNumber) return jsonError(422, "Add the Twilio number and credentials first");
    sent = await sendTwilioMessage(creds, tenant.twilioNumber, to, text);
  }
  if (!sent.ok) return jsonError(422, sent.error ?? "The text could not be sent");
  return NextResponse.json({ message: `Accepted for ${to}. Check that it arrived.` });
});
