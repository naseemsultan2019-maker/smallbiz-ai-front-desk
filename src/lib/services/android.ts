import { prisma } from "../db";
import { env } from "../env";
import { errorMessage, safeJsonParse } from "../json";
import { normalizePhone } from "../phone";
import { isWithinBusinessHours } from "../time";
import { markMessageUndelivered } from "./delivery";
import { rememberWebhook } from "./webhook-log";
import { sendEmail } from "../messaging/email";
import { sendSemaphoreSms, toSemaphoreNumber } from "../messaging/semaphore";
import { HTTPSMS_CALL_PREFIX, HTTPSMS_EXTERNAL_PREFIX, verifyHttpSmsJwt, type HttpSmsEvent } from "../messaging/httpsms";
import { loadTenantByAndroidNumber, type TenantWithData } from "./conversation";
import { runInBackground } from "../background";
import { handleInboundSms, isIgnoredNumber, processMissedCall } from "./sms";

/**
 * A missed call reported this long after it happened is not texted. It happens when the shop phone was
 * offline (no data, airplane mode, dead battery) and httpSMS delivers a backlog when it reconnects:
 * "Sorry we missed your call!" six hours later, possibly at 2 AM, does more harm than good.
 */
export const MAX_MISSED_CALL_AGE_MS = 3 * 60 * 60 * 1000;

export interface AndroidWebhookOutcome {
  status: number;
  outcome: string;
}

function eventTime(event: HttpSmsEvent): Date | null {
  const raw = event.data?.timestamp ?? event.time;
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function providerId(event: HttpSmsEvent): string | null {
  return event.data?.message_id ?? event.data?.id ?? event.id ?? null;
}

/**
 * Handles every httpSMS webhook for every client. The client is found by the SIM number in data.owner,
 * then the JWT is verified with that client's signing key (or the global one). After a valid signature the
 * response is always 2xx so httpSMS doesn't retry and double-text; duplicates are absorbed by the
 * CallSid claim (missed calls) and the unique externalId (texts).
 */
export async function handleHttpSmsWebhook(params: { raw: string; authorization: string | null; eventTypeHeader: string | null; now?: Date }): Promise<AndroidWebhookOutcome> {
  const result = await processHttpSmsWebhook(params);
  // Remembered for the setup check: "nothing ever arrived" and "arrived, but the signing key is wrong" need different fixes.
  if (result.tenantId) await rememberWebhook("httpsms", result.tenantId, result.outcome, params.now);
  return { status: result.status, outcome: result.outcome };
}

async function processHttpSmsWebhook(params: { raw: string; authorization: string | null; eventTypeHeader: string | null; now?: Date }): Promise<AndroidWebhookOutcome & { tenantId?: string }> {
  const now = params.now ?? new Date();
  const event = safeJsonParse<HttpSmsEvent | null>(params.raw, null);
  if (!event || typeof event !== "object") return { status: 400, outcome: "invalid_json" };
  const type = (params.eventTypeHeader ?? event.type ?? "").trim();
  const data = event.data ?? {};
  const owner = normalizePhone(data.owner, "PH");
  const tenant = owner ? await loadTenantByAndroidNumber(owner) : null;

  const key = tenant?.httpsmsWebhookKey || env.httpsmsWebhookSigningKey;
  if (key) {
    if (!verifyHttpSmsJwt(params.authorization, key, now.getTime())) return { status: 403, outcome: "invalid_signature", tenantId: tenant?.id };
  } else if (process.env.NODE_ENV === "production") {
    console.error("[httpsms] no webhook signing key for this phone; rejecting");
    return { status: 403, outcome: "no_signing_key", tenantId: tenant?.id };
  }
  if (!tenant) {
    console.warn(`[httpsms] no client uses phone ${data.owner ?? "(none)"}; ignored ${type}`);
    return { status: 200, outcome: "no_tenant" };
  }
  if (!tenant.active) return { status: 200, outcome: "tenant_inactive" };
  if (tenant.smsProvider !== "android") return { status: 200, outcome: "tenant_not_android" };

  const tenantId = tenant.id;
  try {
    switch (type) {
      case "message.phone.received":
        return { ...(await onReceived(tenant, event, now)), tenantId };
      case "message.call.missed":
        return { ...(await onMissedCall(tenant, event, now)), tenantId };
      case "message.send.failed":
      case "message.send.expired":
        return { ...(await onSendFailed(event, type)), tenantId };
      case "phone.heartbeat.offline":
      case "phone.heartbeat.online":
        return { ...(await onHeartbeat(tenant, type === "phone.heartbeat.online" ? "online" : "offline", now)), tenantId };
      case "message.phone.sent":
      case "message.phone.delivered":
        // Our row was already marked "sent" when httpSMS accepted it; nothing else to record.
        return { status: 200, outcome: "ack", tenantId };
      default:
        return { status: 200, outcome: `ignored_${type || "unknown"}` };
    }
  } catch (err) {
    console.error(`[httpsms] ${type} handler error for ${tenant.slug}`, errorMessage(err));
    return { status: 200, outcome: "handler_error", tenantId };
  }
}

async function onReceived(tenant: TenantWithData, event: HttpSmsEvent, now: Date): Promise<AndroidWebhookOutcome> {
  const id = providerId(event);
  const result = await handleInboundSms({
    tenant,
    from: event.data?.contact ?? "",
    body: event.data?.content ?? "",
    messageSid: id ? `${HTTPSMS_EXTERNAL_PREFIX}${id}` : null,
    now,
    defer: (task) => runInBackground("httpsms reply", task),
  });
  return { status: 200, outcome: `sms_${result.kind}` };
}

async function onMissedCall(tenant: TenantWithData, event: HttpSmsEvent, now: Date): Promise<AndroidWebhookOutcome> {
  const from = event.data?.contact ?? "";
  const id = providerId(event);
  if (!id) return { status: 200, outcome: "call_no_id" };
  const callSid = `${HTTPSMS_CALL_PREFIX}${id}`;
  const callAt = eventTime(event) ?? now;
  const normalized = normalizePhone(from, tenant.country);
  if (isIgnoredNumber(tenant, normalized)) return { status: 200, outcome: "call_ignored" };

  if (now.getTime() - callAt.getTime() > MAX_MISSED_CALL_AGE_MS) {
    await prisma.callEvent.upsert({
      where: { callSid },
      create: { tenantId: tenant.id, callSid, fromPhone: normalized ?? from, toPhone: tenant.androidPhoneNumber ?? "", status: "no-answer", missed: true, reason: "no-answer", skipped: "stale", createdAt: callAt },
      update: {},
    });
    return { status: 200, outcome: "call_stale" };
  }
  // The phone rang and nobody answered. Outside business hours the after-hours wording is used.
  const reason = isWithinBusinessHours(tenant, callAt) ? "no-answer" : "after-hours";
  const result = await processMissedCall({ tenant, callSid, from, to: tenant.androidPhoneNumber ?? "", reason, now });
  return { status: 200, outcome: result.sent ? "call_texted" : `call_${result.skipped ?? "not_sent"}` };
}

async function onSendFailed(event: HttpSmsEvent, type: string): Promise<AndroidWebhookOutcome> {
  const id = providerId(event);
  if (!id) return { status: 200, outcome: "failed_no_id" };
  const externalId = `${HTTPSMS_EXTERNAL_PREFIX}${id}`;
  const msg = await prisma.message.findUnique({ where: { externalId } });
  if (!msg) return { status: 200, outcome: "failed_unknown_message" };
  const why = event.data?.failure_reason ?? event.data?.error_message ?? event.data?.reason ?? (type === "message.send.expired" ? "phone did not send it in time (offline?)" : "phone could not send it");
  await markMessageUndelivered(msg.id, `httpSMS: ${why}`);
  return { status: 200, outcome: "marked_failed" };
}

async function onHeartbeat(tenant: TenantWithData, status: "online" | "offline", now: Date): Promise<AndroidWebhookOutcome> {
  // Atomic transition so a burst of identical heartbeats alerts once.
  const changed = await prisma.tenant.updateMany({ where: { id: tenant.id, androidStatus: { not: status } }, data: { androidStatus: status, androidStatusAt: now } });
  if (changed.count === 0) return { status: 200, outcome: `heartbeat_${status}_unchanged` };
  if (tenant.isDemo) return { status: 200, outcome: `heartbeat_${status}` };

  const subject =
    status === "offline"
      ? `⚠️ ${tenant.name}: shop phone is OFFLINE — missed-call texts are paused`
      : `✅ ${tenant.name}: shop phone is back online`;
  const text =
    status === "offline"
      ? [
          subject,
          "",
          "The Android phone that sends your automatic texts has stopped checking in. Until it reconnects, missed callers will NOT get a text and SMS replies will wait.",
          "",
          "Please check, in this order:",
          "1. The phone is switched on and charging.",
          "2. Mobile data or Wi-Fi is on (and the SIM has load / an active promo).",
          "3. The httpSMS app is open and signed in.",
          "4. Battery saver / 'sleeping apps' is OFF for httpSMS (Settings > Apps > httpSMS > Battery > Unrestricted).",
          "",
          "Facebook Messenger auto-replies keep working; they don't use this phone.",
        ].join("\n")
      : `${subject}\n\nMissed-call texts and SMS replies are working again.`;

  const tasks: Array<Promise<unknown>> = [];
  if (tenant.ownerEmail) tasks.push(sendEmail(tenant.ownerEmail, subject, text));
  if (env.operatorAlertEmail && env.operatorAlertEmail !== tenant.ownerEmail) tasks.push(sendEmail(env.operatorAlertEmail, subject, text));
  // The offline phone can't text its own owner, so a PH owner is told through Semaphore when it's configured.
  const ownerMobile = normalizePhone(tenant.ownerPhone, tenant.country);
  if (status === "offline" && env.semaphoreApiKey && toSemaphoreNumber(ownerMobile) && ownerMobile !== tenant.androidPhoneNumber) {
    tasks.push(sendSemaphoreSms(ownerMobile!, `${tenant.name}: your auto-text phone is offline. Turn on data/Wi-Fi and open the httpSMS app so missed callers get texted again.`, tenant.semaphoreSenderName));
  }
  const results = await Promise.allSettled(tasks);
  const failures = results.filter((r) => r.status === "rejected" || (r.status === "fulfilled" && (r.value as { ok?: boolean }).ok === false));
  if (failures.length) console.error(`[httpsms] ${failures.length} heartbeat alert(s) failed for ${tenant.slug}`);
  return { status: 200, outcome: `heartbeat_${status}` };
}
