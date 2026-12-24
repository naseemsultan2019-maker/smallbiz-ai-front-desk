import { prisma } from "../db";
import { env } from "../env";
import { errorMessage } from "../json";
import { getAiProvider, type AiReplyInput } from "../ai";
import { resolveTwilioCredentials } from "../messaging/twilio";
import { toSemaphoreNumber } from "../messaging/semaphore";
import { normalizePhone } from "../phone";
import { parseBusinessHours } from "../time";
import { buildTenantContext, type TenantWithData } from "./conversation";
import { parseAlertChannels, smsAlertRail } from "./handoff";
import { lastRun } from "./scheduler";
import { lastWebhook } from "./webhook-log";

/** ok = proven working; warn = works, with a catch; fail = broken; todo = not set up yet, or optional. */
export type CheckStatus = "ok" | "warn" | "fail" | "todo";

export interface Check {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

const check = (id: string, label: string, status: CheckStatus, detail: string): Check => ({ id, label, status, detail });

async function getJson(url: string, headers: Record<string, string>): Promise<{ status: number; ok: boolean; json: Record<string, unknown> }> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  return { status: res.status, ok: res.ok, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

function ago(from: Date, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - from.getTime()) / 60_000));
  if (minutes < 2) return "just now";
  if (minutes < 120) return `${minutes} minutes ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} hours ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

const SAMPLE_QUESTION: AiReplyInput = {
  tenant: {
    name: "Setup Check Salon",
    niche: "salon",
    ownerName: "Joy",
    timezone: "Asia/Manila",
    hoursDescription: "Mon-Sun: 10:00-19:00",
    isOpenNow: true,
    localTime: "Monday, 10:30 AM",
    address: null,
    website: null,
    bookingLink: null,
    orderLink: null,
    brandTone: "friendly",
    customPrompt: "",
    catalog: [{ name: "Gel Manicure", price: "₱450", description: "", category: "Nails", available: true }],
    faqs: [],
  },
  channel: "sms",
  history: [],
  latestMessage: "magkano po gel manicure?",
  knownDetails: {},
  contactLabel: "Customer",
  source: "inbound",
};

/** One real question to the configured AI. A wrong key, model name or used-up free quota shows up here, not with a customer. */
async function checkAi(): Promise<Check> {
  const label = "AI replies";
  const provider = getAiProvider();
  if (provider.name === "fallback") {
    return check("ai", label, "warn", "No AI key: the built-in responder answers from each price list and FAQ. It is free but handles unusual questions poorly. A free Groq key makes it much better.");
  }
  const model = provider.name === "openai" ? env.openaiModel : env.anthropicModel;
  const started = Date.now();
  try {
    const reply = await provider.generateReply(SAMPLE_QUESTION);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (!reply.reply_text.includes("450")) return check("ai", label, "warn", `${model} answered in ${seconds}s but did not quote the listed price: "${reply.reply_text.slice(0, 140)}"`);
    return check("ai", label, "ok", `${model} answered correctly in ${seconds}s.`);
  } catch (err) {
    return check("ai", label, "fail", `${model} failed: ${errorMessage(err).slice(0, 240)}. Customers still get answers from the built-in responder.`);
  }
}

/** Checks of the whole installation (the /admin/setup page). */
export async function systemChecks(now: Date = new Date()): Promise<Check[]> {
  const checks: Check[] = [];
  const production = process.env.NODE_ENV === "production";
  const url = env.publicBaseUrl;
  checks.push(
    url.startsWith("https://")
      ? check("url", "Public address", "ok", url)
      : check("url", "Public address", production ? "fail" : "todo", `${url} is not a public https address, so phones and Facebook can't reach this app. Set PUBLIC_BASE_URL once it is hosted.`),
  );

  const password = env.adminPassword ?? "";
  checks.push(
    password.length >= 12 && !password.startsWith("change-me")
      ? check("password", "Admin password", "ok", "Set.")
      : check("password", "Admin password", production ? "fail" : "warn", "Use a long ADMIN_PASSWORD (12+ characters): this dashboard holds customers' names and numbers."),
  );
  checks.push(
    process.env.SESSION_SECRET?.trim()
      ? check("session", "Session secret", "ok", "Set.")
      : check("session", "Session secret", "warn", "SESSION_SECRET is empty, so the admin password signs logins. Set 32+ random characters."),
  );

  const postgres = /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? "");
  checks.push(
    postgres || !production
      ? check("database", "Database", "ok", postgres ? "Postgres." : "SQLite file, fine for local use.")
      : check("database", "Database", "warn", "SQLite in production: free hosts erase it on every restart. Use a Postgres address (Neon has a free plan)."),
  );

  const last = await lastRun();
  const every = env.schedulerMinutes;
  const overdueMs = Math.max(every * 3, 90) * 60_000;
  checks.push(
    last && now.getTime() - last.getTime() < overdueMs
      ? check("scheduler", "Follow-ups and reply recovery", "ok", `Last ran ${ago(last, now)}.`)
      : check(
          "scheduler",
          "Follow-ups and reply recovery",
          last ? "fail" : "todo",
          `${last ? `Last ran ${ago(last, now)}` : "Has not run yet"}. ${every ? `The built-in scheduler runs every ${every} minutes while the app is awake.` : "Set SCHEDULER_MINUTES=30, or call /api/cron/followups from a cron service."}`,
        ),
  );

  checks.push(await checkAi());
  checks.push(
    env.resendApiKey
      ? check("email", "Email alerts", env.alertEmailFrom.includes("yourdomain.com") || env.alertEmailFrom.includes("example.com") ? "fail" : "ok", `Resend key set. Alerts come from ${env.alertEmailFrom}.`)
      : check("email", "Email alerts", "todo", "Optional. Without RESEND_API_KEY, owners are alerted by text only and nobody is emailed when a shop phone goes offline."),
  );
  checks.push(
    !env.metaAppSecret && !env.metaAppId && !env.metaVerifyToken
      ? check("meta", "Facebook and Instagram", "todo", "Not set up. Optional: missed calls and texting work without it.")
      : env.metaAppSecret && env.metaAppId && env.metaVerifyToken
        ? check("meta", "Facebook and Instagram", "ok", "App ID, secret and verify token are set. Each client's page shows whether its Page is connected.")
        : check(
            "meta",
            "Facebook and Instagram",
            "fail",
            `Missing: ${[!env.metaAppId && "META_APP_ID (without it the AI mistakes its own replies for the owner's and pauses)", !env.metaAppSecret && "META_APP_SECRET", !env.metaVerifyToken && "META_VERIFY_TOKEN"].filter(Boolean).join(", ")}.`,
          ),
  );
  if (env.dryRunOutbound) checks.push(check("dry-run", "Practice mode", "warn", "DRY_RUN_OUTBOUND is on: messages are recorded but never sent."));
  return checks;
}

async function checkTwilio(tenant: TenantWithData): Promise<Check[]> {
  const label = "Twilio number";
  const creds = resolveTwilioCredentials(tenant);
  if (!tenant.twilioNumber) return [check("twilio", label, "todo", "No Twilio number yet. Add it under Edit settings › Connections.")];
  if (!creds) return [check("twilio", label, "fail", "No Twilio account SID and token, here or in the server settings.")];
  const auth = { Authorization: `Basic ${Buffer.from(`${creds.accountSid}:${creds.authToken}`).toString("base64")}` };
  const res = await getJson(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(creds.accountSid)}/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(tenant.twilioNumber)}`, auth);
  if (!res.ok) return [check("twilio", label, "fail", `Twilio refused the login (${res.status}): ${String(res.json.message ?? "check the SID and token")}`)];
  const number = (res.json.incoming_phone_numbers as Array<{ voice_url?: string; sms_url?: string }> | undefined)?.[0];
  if (!number) return [check("twilio", label, "fail", `${tenant.twilioNumber} is not in this Twilio account.`)];
  const voice = `${env.publicBaseUrl}/api/webhooks/twilio/voice`;
  const sms = `${env.publicBaseUrl}/api/webhooks/twilio/sms`;
  const checks = [
    number.voice_url === voice
      ? check("twilio", label, "ok", "Login works and calls come to this app.")
      : check("twilio", label, "fail", `"A call comes in" points to ${number.voice_url || "nothing"}. Set it to ${voice}`),
  ];
  checks.push(
    number.sms_url === sms
      ? check("twilio-sms", "Twilio incoming texts", "ok", "Texts come to this app.")
      : check("twilio-sms", "Twilio incoming texts", "warn", `"A message comes in" points to ${number.sms_url || "nothing"}. Set it to ${sms} (or on the Messaging Service, if the number is in one).`),
  );
  return checks;
}

async function checkAndroid(tenant: TenantWithData, now: Date): Promise<Check[]> {
  const label = "Shop phone (httpSMS)";
  if (!tenant.androidPhoneNumber || !tenant.httpsmsApiKey) return [check("android", label, "todo", "Add the shop phone's number and its httpSMS API key under Edit settings › Connections.")];
  if (!tenant.httpsmsWebhookKey && !env.httpsmsWebhookSigningKey) return [check("android", label, "fail", "No signing key, so this app refuses everything the phone sends. Set HTTPSMS_WEBHOOK_SIGNING_KEY and use the same key in httpSMS.")];
  const seen = await lastWebhook("httpsms", tenant.id);
  if (!seen) {
    return [check("android", label, "todo", `Nothing received from the phone yet. In httpSMS › Settings › Webhooks use ${env.publicBaseUrl}/api/webhooks/httpsms, then call the shop number and let it ring out.`)];
  }
  const when = ago(new Date(seen.at), now);
  if (seen.outcome === "invalid_signature") return [check("android", label, "fail", `The phone reached this app ${when}, but the signing key in httpSMS doesn't match the one here.`)];
  if (tenant.androidStatus === "offline") return [check("android", label, "fail", `httpSMS reports the phone offline since ${tenant.androidStatusAt ? ago(tenant.androidStatusAt, now) : when}. Check its power, data and battery settings.`)];
  return [check("android", label, "ok", `Last heard from the phone ${when}.`)];
}

async function checkMetaPage(tenant: TenantWithData): Promise<Check[]> {
  const label = "Facebook Page";
  if (!tenant.metaPageId && !tenant.metaPageAccessToken) return [check("page", label, "todo", "Not connected. Optional.")];
  if (!tenant.metaPageId || !tenant.metaPageAccessToken) return [check("page", label, "fail", "Both the Page ID and the Page access token are needed.")];
  const headers = { Authorization: `Bearer ${tenant.metaPageAccessToken}` };
  const base = `https://graph.facebook.com/${env.metaGraphVersion}`;
  const me = await getJson(`${base}/me?fields=id,name`, headers);
  const apiError = (json: Record<string, unknown>) => String((json.error as { message?: string } | undefined)?.message ?? "request failed");
  if (!me.ok) return [check("page", label, "fail", `Facebook refused the token: ${apiError(me.json)}`)];
  if (String(me.json.id) !== tenant.metaPageId) return [check("page", label, "fail", `The token belongs to "${String(me.json.name)}" (${String(me.json.id)}), not to Page ${tenant.metaPageId}. Use the Page's own token.`)];
  const subs = await getJson(`${base}/${encodeURIComponent(tenant.metaPageId)}/subscribed_apps`, headers);
  if (!subs.ok) return [check("page", label, "warn", `The token works, but the subscription can't be read: ${apiError(subs.json)}`)];
  const apps = (subs.json.data as Array<{ id?: string; subscribed_fields?: string[] }> | undefined) ?? [];
  const ours = env.metaAppId ? apps.find((a) => a.id === env.metaAppId) : apps[0];
  const missing = ["messages", "messaging_postbacks", "message_echoes", "feed"].filter((f) => !ours?.subscribed_fields?.includes(f));
  return [missing.length ? check("page", label, "fail", `The Page doesn't send this app: ${missing.join(", ")}. See section 7.3 of the deployment guide.`) : check("page", label, "ok", `Connected to "${String(me.json.name)}".`)];
}

function checkAlerts(tenant: TenantWithData): Check {
  const label = "Owner alerts";
  const problems: string[] = [];
  const routes: string[] = [];
  for (const channel of parseAlertChannels(tenant.alertChannels)) {
    if (channel === "email") {
      if (tenant.ownerEmail && env.resendApiKey) routes.push(`email to ${tenant.ownerEmail}`);
      else problems.push(tenant.ownerEmail ? "email needs RESEND_API_KEY" : "no owner email");
      continue;
    }
    const to = normalizePhone(channel === "whatsapp" ? (tenant.ownerWhatsapp ?? tenant.ownerPhone) : tenant.ownerPhone, tenant.country);
    if (!to) {
      problems.push(`no owner number for ${channel}`);
      continue;
    }
    if (channel === "whatsapp") {
      if (env.twilioWhatsappFrom && resolveTwilioCredentials(tenant)) routes.push(`WhatsApp to ${to}`);
      else problems.push("WhatsApp needs Twilio and TWILIO_WHATSAPP_FROM");
      continue;
    }
    const rail = smsAlertRail(tenant);
    if (rail === "semaphore" && toSemaphoreNumber(to)) routes.push(`text to ${to} through Semaphore`);
    else if (rail === "android") routes.push(`text to ${to} from the shop phone`);
    else if (resolveTwilioCredentials(tenant) && (env.twilioAlertFrom || tenant.twilioNumber || tenant.alphaSenderId)) routes.push(`text to ${to} through Twilio`);
    else problems.push(`nothing can text ${to} yet`);
  }
  if (routes.length === 0) return check("alerts", label, "fail", `No alert can reach the owner: ${problems.join("; ")}.`);
  return check("alerts", label, problems.length ? "warn" : "ok", `${routes.join(", ")}${problems.length ? `. Not working: ${problems.join("; ")}` : ""}. Use the test button to prove it.`);
}

/** Checks of one client (the client's page). Reads only: nothing is sent or changed. */
export async function tenantChecks(tenant: TenantWithData, now: Date = new Date()): Promise<Check[]> {
  const checks: Check[] = [];
  if (!tenant.active) checks.push(check("active", "Client active", "fail", "Switched off: calls and messages are ignored."));
  checks.push(
    tenant.catalogItems.length || tenant.faqs.length
      ? check("knowledge", "Price list and FAQ", tenant.catalogItems.length ? "ok" : "warn", `${tenant.catalogItems.length} prices, ${tenant.faqs.length} FAQs.${tenant.catalogItems.length ? "" : " Without prices, every price question goes to the owner."}`)
      : check("knowledge", "Price list and FAQ", "fail", "Empty, so the AI can't answer anything."),
  );
  const open = Object.values(parseBusinessHours(tenant.businessHours)).some((ranges) => ranges && ranges.length > 0);
  checks.push(open ? check("hours", "Opening hours", "ok", buildTenantContext(tenant, now).hoursDescription) : check("hours", "Opening hours", "warn", "Closed every day, so every caller gets the after-hours text."));

  const guarded = async (id: string, label: string, run: () => Promise<Check[]>): Promise<Check[]> => {
    try {
      return await run();
    } catch (err) {
      return [check(id, label, "fail", `Could not check: ${errorMessage(err)}`)];
    }
  };
  const live = await Promise.all([
    tenant.smsProvider === "android" ? guarded("android", "Shop phone (httpSMS)", () => checkAndroid(tenant, now)) : guarded("twilio", "Twilio number", () => checkTwilio(tenant)),
    guarded("page", "Facebook Page", () => checkMetaPage(tenant)),
  ]);
  checks.push(...live.flat(), checkAlerts(tenant));

  const failed = await prisma.message.findFirst({
    where: { tenantId: tenant.id, direction: "outbound", status: "failed", createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } },
    orderBy: { createdAt: "desc" },
  });
  if (failed) checks.push(check("failed", "Undelivered messages", "warn", `Latest, ${ago(failed.createdAt, now)}: ${failed.error ?? "unknown error"}`));
  return checks;
}
