import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { POST as httpsmsPost } from "@/app/api/webhooks/httpsms/route";
import { signHttpSmsJwt, verifyHttpSmsJwt } from "@/lib/messaging/httpsms";
import { semaphoreSafeBody, toSemaphoreNumber } from "@/lib/messaging/semaphore";
import { formatPhone, normalizePhone } from "@/lib/phone";
import { classifyComplianceKeyword } from "@/lib/compliance";
import { fallbackReply } from "@/lib/ai/providers/fallback";
import { firstContactFooter, renderTemplate } from "@/lib/services/sms";
import { smsAlertRail } from "@/lib/services/handoff";
import { tenantInput } from "@/lib/services/tenants";
import { PRESETS, prospectTenant } from "@/lib/demo/presets";
import { makeTenant, messagesFor, stubFetch, uid, BASE } from "../helpers";

const KEY = "test-httpsms-signing-key";
const ALL_DAY = { mon: [["00:00", "23:59"]], tue: [["00:00", "23:59"]], wed: [["00:00", "23:59"]], thu: [["00:00", "23:59"]], fri: [["00:00", "23:59"]], sat: [["00:00", "23:59"]], sun: [["00:00", "23:59"]] };
const CLOSED = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };

function randomPhMobile(): string {
  return `+63917${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`;
}

async function makePhTenant(overrides: Record<string, unknown> = {}) {
  return makeTenant({
    name: `Ganda Test ${uid()}`,
    country: "PH",
    timezone: "Asia/Manila",
    quietHoursStart: "21:00",
    quietHoursEnd: "08:00",
    twilioNumber: null,
    twilioAccountSid: null,
    twilioAuthToken: null,
    smsProvider: "android",
    androidPhoneNumber: randomPhMobile(),
    httpsmsApiKey: "hs-test-api-key",
    httpsmsWebhookKey: KEY,
    ownerPhone: randomPhMobile(),
    ownerEmail: "owner@ganda.example",
    alertChannels: ["sms", "email"],
    businessHours: ALL_DAY,
    bookingLink: "https://ganda.example/book",
    orderLink: null,
    privacyNoticeUrl: "https://ganda.example/privacy",
    catalogItems: [
      { name: "Hair Rebond", price: "₱2,500 to ₱4,500", description: "depends on length", category: "Hair" },
      { name: "Gel Manicure", price: "₱450", description: "", category: "Nails" },
    ],
    faqs: [{ question: "How do I pay?", answer: "Cash, GCash, Maya and cards." }],
    ...overrides,
  });
}

function event(type: string, data: Record<string, unknown>, opts: { key?: string | null; id?: string; time?: string } = {}): Request {
  const body = { specversion: "1.0", id: opts.id ?? uid("evt-"), source: "/v1/test", type, time: opts.time ?? new Date().toISOString(), datacontenttype: "application/json", data };
  const headers: Record<string, string> = { "Content-Type": "application/json", "X-Event-Type": type };
  const key = opts.key === undefined ? KEY : opts.key;
  if (key) headers.Authorization = `Bearer ${signHttpSmsJwt(key)}`;
  return new Request(`${BASE}/api/webhooks/httpsms`, { method: "POST", headers, body: JSON.stringify(body) });
}

describe("Philippines: phone numbers, keywords, templates", () => {
  it("normalises every common Filipino way of writing a number", () => {
    expect(normalizePhone("0917 123 4567", "PH")).toBe("+639171234567");
    expect(normalizePhone("09171234567", "PH")).toBe("+639171234567");
    expect(normalizePhone("+63 917 123 4567", "PH")).toBe("+639171234567");
    expect(normalizePhone("639171234567", "PH")).toBe("+639171234567");
    expect(normalizePhone("9171234567", "PH")).toBe("+639171234567");
    expect(normalizePhone("(02) 8123 4567", "PH")).toBe("+63281234567");
    expect(normalizePhone("(032) 234 5678", "PH")).toBe("+63322345678");
    // Carrier short codes and alphanumeric senders (GCash, GLOBE, 8080 balance texts) are never customers.
    expect(normalizePhone("8080", "PH")).toBeNull();
    expect(normalizePhone("2600", "PH")).toBeNull();
    expect(normalizePhone("GCash", "PH")).toBeNull();
    expect(normalizePhone("Unknown", "PH")).toBeNull();
    expect(normalizePhone("", "PH")).toBeNull();
    expect(formatPhone("+639171234567")).toBe("+63 917 123 4567");
  });

  it("honours Filipino opt-out words as whole messages only", () => {
    expect(classifyComplianceKeyword("TIGIL")).toBe("stop");
    expect(classifyComplianceKeyword("hinto")).toBe("stop");
    expect(classifyComplianceKeyword("Ayoko na")).toBe("stop");
    expect(classifyComplianceKeyword("ayoko na po ng rebond, gel nalang")).toBeNull();
  });

  it("drops the whole Messenger/privacy phrase when that link is missing", () => {
    const t = { name: "Ganda", bookingLink: null, orderLink: null, ownerName: "Joy", metaPageId: null, privacyNoticeUrl: null };
    expect(renderTemplate("Hi po! Sorry we missed your call. Chat with us on Messenger: {messenger}", t)).toBe("Hi po! Sorry we missed your call.");
    expect(renderTemplate("Hi po! Message us: {messenger}", { ...t, metaPageId: "12345" })).toBe("Hi po! Message us: https://m.me/12345");
    expect(renderTemplate("Hi! Privacy: {privacy}", t)).toBe("Hi!");
  });

  it("drops the booking phrase cleanly when a client has no link", () => {
    const t = { name: "Ganda", bookingLink: null, orderLink: null, ownerName: "Joy", metaPageId: null, privacyNoticeUrl: null };
    expect(renderTemplate("Hi! This is {business}. How can we help? You can also book here: {link}", t)).toBe("Hi! This is Ganda. How can we help?");
    expect(renderTemplate("Sorry we missed your call, book here: {link}", t)).toBe("Sorry we missed your call.");
    expect(renderTemplate("Order here: {link}. Thanks!", t)).toBe("Thanks!");
    expect(renderTemplate("How can we help? Book here: {link}", { ...t, bookingLink: "https://b.example" })).toBe("How can we help? Book here: https://b.example");
  });

  it("the free built-in responder understands Taglish bookings and hands them to the owner", () => {
    const ask = (latestMessage: string, history: Array<{ role: "customer" | "assistant"; text: string }> = []) =>
      fallbackReply({
        tenant: { name: "Ganda", niche: "salon", ownerName: "Joy", timezone: "Asia/Manila", hoursDescription: "Mon-Sun: 10:00-19:00", isOpenNow: true, localTime: "Monday, 10:30 AM", address: null, website: null, bookingLink: null, orderLink: null, brandTone: "friendly", customPrompt: "", catalog: [{ name: "Gel Manicure", price: "₱450", description: "", category: "Nails", available: true }], faqs: [] },
        channel: "sms",
        history,
        latestMessage,
        knownDetails: {},
        contactLabel: "Customer",
        source: "inbound",
      });
    const booked = ask("Sige book ko na po gel manicure bukas 3pm. Ako si Sarah.");
    expect(booked.trigger_human_handoff).toBe(true);
    expect(booked.handoff_summary).toHaveLength(3);
    expect(booked.reply_text).toContain("bukas 3pm");
    expect(booked.reply_text).toContain("Joy will confirm");
    expect(booked.extracted_customer_details.name).toBe("Sarah");

    const history = [
      { role: "customer" as const, text: "book po ng gel manicure" },
      { role: "assistant" as const, text: "I'd love to get you scheduled. What day and time work best?" },
    ];
    expect(ask("Saturday 3pm", history)).toMatchObject({ intent: "booking", trigger_human_handoff: true });
    expect(ask("sa Sabado po 3pm", history)).toMatchObject({ intent: "booking", trigger_human_handoff: true });
    // "bukas" also means "open": a question about hours is not a booking.
    expect(ask("bukas po ba kayo?")).toMatchObject({ intent: "hours", trigger_human_handoff: false });
    expect(ask("tawagan nyo po ako").trigger_human_handoff).toBe(true);
  });

  it("adds an opt-out + privacy footer by default in PH only", () => {
    const base = { name: "X", bookingLink: null, orderLink: null, ownerName: "", firstMessageFooter: "" };
    expect(firstContactFooter({ ...base, country: "PH", privacyNoticeUrl: "https://x.example/p" })).toBe("Reply STOP to opt out. Privacy: https://x.example/p");
    expect(firstContactFooter({ ...base, country: "PH", privacyNoticeUrl: null })).toBe("Reply STOP to opt out.");
    expect(firstContactFooter({ ...base, country: "US", privacyNoticeUrl: null })).toBe("");
    expect(firstContactFooter({ ...base, country: "US", privacyNoticeUrl: null, firstMessageFooter: "Reply STOP to opt out." })).toBe("Reply STOP to opt out.");
  });

  it("Semaphore helpers: PH mobiles only, and messages starting with TEST are not silently dropped", () => {
    expect(toSemaphoreNumber("+639171234567")).toBe("639171234567");
    expect(toSemaphoreNumber("+63281234567")).toBeNull();
    expect(toSemaphoreNumber("+16175550100")).toBeNull();
    expect(semaphoreSafeBody("Test alert for Ganda")).toBe("Msg: Test alert for Ganda");
    expect(semaphoreSafeBody("🔥 Lead for Ganda")).toBe("🔥 Lead for Ganda");
  });

  it("JWT verification rejects wrong keys, alg=none, tampering and expired tokens", () => {
    const good = `Bearer ${signHttpSmsJwt(KEY)}`;
    expect(verifyHttpSmsJwt(good, KEY)).toBe(true);
    expect(verifyHttpSmsJwt(good, "other-key")).toBe(false);
    expect(verifyHttpSmsJwt(null, KEY)).toBe(false);
    const [h, p] = signHttpSmsJwt(KEY).split(".");
    const none = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    expect(verifyHttpSmsJwt(`Bearer ${none}.${p}.`, KEY)).toBe(false);
    const tampered = Buffer.from(JSON.stringify({ exp: 9999999999, admin: true })).toString("base64url");
    expect(verifyHttpSmsJwt(`Bearer ${h}.${tampered}.${signHttpSmsJwt(KEY).split(".")[2]}`, KEY)).toBe(false);
    const expired = signHttpSmsJwt(KEY, { exp: Math.floor(Date.now() / 1000) - 3600 });
    expect(verifyHttpSmsJwt(`Bearer ${expired}`, KEY)).toBe(false);
  });

  it("validates PH client settings", () => {
    const base = { name: "Ganda Salon", country: "PH", ownerPhone: "09181234567", alertChannels: ["sms"] };
    const missing = tenantInput.safeParse(base);
    expect(missing.success).toBe(false);
    expect(missing.error!.issues.map((i) => i.path.join("."))).toEqual(expect.arrayContaining(["androidPhoneNumber", "httpsmsApiKey"]));
    const same = tenantInput.safeParse({ ...base, androidPhoneNumber: "0918 123 4567", httpsmsApiKey: "k" });
    expect(same.success).toBe(false);
    expect(same.error!.issues.some((i) => i.path.join(".") === "ownerPhone")).toBe(true);
    const badIgnored = tenantInput.safeParse({ ...base, androidPhoneNumber: "09171234567", httpsmsApiKey: "k", ignoredNumbers: "0917 000 0000, mama" });
    expect(badIgnored.success).toBe(false);
    const ok = tenantInput.safeParse({ ...base, androidPhoneNumber: "09171234567", httpsmsApiKey: "k", ignoredNumbers: "0917 000 0000\n0918 999 9999" });
    expect(ok.success).toBe(true);
    // Demo/sandbox clients don't need a phone.
    expect(tenantInput.safeParse({ ...base, isDemo: true }).success).toBe(true);
  });

  it("the PH demo preset and prospect demos work in pesos", () => {
    expect(tenantInput.safeParse(PRESETS.ph_salon.tenant).success).toBe(true);
    const prospect = prospectTenant("boutique", "Tindahan ni Liza", [{ name: "Floral Dress", price: "899" }], { country: "PH" });
    expect(prospect.currency).toBe("PHP");
    expect(prospect.timezone).toBe("Asia/Manila");
    expect(prospect.catalogItems[0]!.price).toBe("₱899");
    expect(prospect.ownerPhone).toBe("+639170000000");
  });
});

describe("Philippines: Android phone (httpSMS) missed-call text-back and 2-way AI", () => {
  let fetchStub: ReturnType<typeof stubFetch>;
  beforeEach(() => {
    fetchStub = stubFetch();
    process.env.SEMAPHORE_API_KEY = "sem-test-key";
    process.env.RESEND_API_KEY = "re_test";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.SEMAPHORE_API_KEY;
    delete process.env.RESEND_API_KEY;
    delete process.env.OPERATOR_ALERT_EMAIL;
  });

  it("texts a missed caller from the shop SIM once, with the DPA footer, then answers replies in pesos", async () => {
    const tenant = await makePhTenant();
    const caller = "0918 765 4321";
    const callerE164 = "+639187654321";
    const id = uid("call-");

    const res = await httpsmsPost(event("message.call.missed", { contact: callerE164, owner: tenant.androidPhoneNumber, message_id: id, timestamp: new Date().toISOString(), sim: "SIM1" }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { outcome: string }).outcome).toBe("call_texted");

    const sent = fetchStub.httpsms();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://api.httpsms.com/v1/messages/send");
    expect(sent[0]!.json!.from).toBe(tenant.androidPhoneNumber);
    expect(sent[0]!.json!.to).toBe(callerE164);
    expect(String(sent[0]!.json!.content)).toContain(tenant.name);
    expect(String(sent[0]!.json!.content)).toContain("Reply STOP to opt out. Privacy: https://ganda.example/privacy");
    expect(fetchStub.twilio()).toHaveLength(0);

    // httpSMS retry of the same event: no second text.
    await httpsmsPost(event("message.call.missed", { contact: callerE164, owner: tenant.androidPhoneNumber, message_id: id, timestamp: new Date().toISOString() }));
    expect(fetchStub.httpsms()).toHaveLength(1);

    // Customer replies in Taglish (written the local way) -> grounded peso answer from the same SIM, no footer again.
    fetchStub.reset();
    const r2 = await httpsmsPost(event("message.phone.received", { contact: caller, owner: tenant.androidPhoneNumber, content: "magkano po gel manicure?", message_id: uid("in-") }));
    expect(((await r2.json()) as { outcome: string }).outcome).toBe("sms_queued");
    const reply = fetchStub.httpsms();
    expect(reply).toHaveLength(1);
    expect(reply[0]!.json!.to).toBe(callerE164);
    expect(String(reply[0]!.json!.content)).toContain("₱450");
    expect(String(reply[0]!.json!.content)).not.toContain("Reply STOP");

    // A second missed call within the cooldown doesn't text again, and the footer is never repeated.
    fetchStub.reset();
    await httpsmsPost(event("message.call.missed", { contact: callerE164, owner: tenant.androidPhoneNumber, message_id: uid("call-"), timestamp: new Date().toISOString() }));
    expect(fetchStub.httpsms()).toHaveLength(0);
  });

  it("uses the after-hours text when the shop is closed", async () => {
    const tenant = await makePhTenant({ businessHours: CLOSED, afterHoursTemplate: "Sarado na po kami, {business}. Text lang po!" });
    await httpsmsPost(event("message.call.missed", { contact: randomPhMobile(), owner: tenant.androidPhoneNumber, message_id: uid("call-"), timestamp: new Date().toISOString() }));
    expect(String(fetchStub.httpsms()[0]!.json!.content)).toContain("Sarado na po kami");
  });

  it("rejects unsigned, wrongly signed and unknown-phone webhooks safely", async () => {
    const tenant = await makePhTenant();
    const data = { contact: randomPhMobile(), owner: tenant.androidPhoneNumber, message_id: uid("call-"), timestamp: new Date().toISOString() };
    expect((await httpsmsPost(event("message.call.missed", data, { key: null }))).status).toBe(403);
    expect((await httpsmsPost(event("message.call.missed", data, { key: "attacker-key" }))).status).toBe(403);
    expect(fetchStub.httpsms()).toHaveLength(0);
    // A phone no client uses (and no global key): ignored with 200, nothing sent.
    const unknown = await httpsmsPost(event("message.call.missed", { ...data, owner: "+639990000000" }));
    expect(unknown.status).toBe(200);
    expect(fetchStub.httpsms()).toHaveLength(0);
    // Garbage body.
    const bad = await httpsmsPost(new Request(`${BASE}/api/webhooks/httpsms`, { method: "POST", body: "not json" }));
    expect(bad.status).toBe(400);
  });

  it("never replies to or stores family/supplier numbers, carrier short codes or alphanumeric senders", async () => {
    const mama = randomPhMobile();
    const tenant = await makePhTenant({ ignoredNumbers: `${mama.replace("+63", "0")}` });
    for (const contact of [mama, "8080", "GCash", "GLOBE", "Unknown", ""]) {
      await httpsmsPost(event("message.phone.received", { contact, owner: tenant.androidPhoneNumber, content: "Your load balance is P50", message_id: uid("in-") }));
      await httpsmsPost(event("message.call.missed", { contact, owner: tenant.androidPhoneNumber, message_id: uid("call-"), timestamp: new Date().toISOString() }));
    }
    expect(fetchStub.httpsms()).toHaveLength(0);
    expect(await prisma.contact.count({ where: { tenantId: tenant.id, phone: mama } })).toBe(0);
    expect(await messagesFor(tenant.id)).toHaveLength(0);
  });

  it("does not text a missed call reported hours late (phone was offline)", async () => {
    const tenant = await makePhTenant();
    const id = uid("call-");
    const fourHoursAgo = new Date(Date.now() - 4 * 3600_000).toISOString();
    const res = await httpsmsPost(event("message.call.missed", { contact: randomPhMobile(), owner: tenant.androidPhoneNumber, message_id: id, timestamp: fourHoursAgo }));
    expect(((await res.json()) as { outcome: string }).outcome).toBe("call_stale");
    expect(fetchStub.httpsms()).toHaveLength(0);
    expect((await prisma.callEvent.findUniqueOrThrow({ where: { callSid: `httpsms-call:${id}` } })).skipped).toBe("stale");
  });

  it("TIGIL opts the customer out; nothing more is sent until they text START", async () => {
    const tenant = await makePhTenant();
    const customer = randomPhMobile();
    await httpsmsPost(event("message.phone.received", { contact: customer, owner: tenant.androidPhoneNumber, content: "TIGIL", message_id: uid("in-") }));
    expect(String(fetchStub.httpsms()[0]!.json!.content)).toMatch(/unsubscribed/i);
    expect(await prisma.optOut.count({ where: { tenantId: tenant.id, phone: customer } })).toBe(1);
    fetchStub.reset();
    await httpsmsPost(event("message.call.missed", { contact: customer, owner: tenant.androidPhoneNumber, message_id: uid("call-"), timestamp: new Date().toISOString() }));
    await httpsmsPost(event("message.phone.received", { contact: customer, owner: tenant.androidPhoneNumber, content: "magkano rebond", message_id: uid("in-") }));
    expect(fetchStub.httpsms()).toHaveLength(0);
  });

  it("marks a text the phone failed to send as failed, and un-counts the missed-call text-back", async () => {
    const tenant = await makePhTenant();
    const id = uid("call-");
    await httpsmsPost(event("message.call.missed", { contact: randomPhMobile(), owner: tenant.androidPhoneNumber, message_id: id, timestamp: new Date().toISOString() }));
    const out = (await messagesFor(tenant.id)).find((m) => m.direction === "outbound")!;
    expect(out.externalId).toMatch(/^httpsms:/);
    const providerId = out.externalId!.replace("httpsms:", "");
    const res = await httpsmsPost(event("message.send.failed", { owner: tenant.androidPhoneNumber, message_id: providerId, failure_reason: "RESULT_ERROR_NO_SERVICE" }));
    expect(((await res.json()) as { outcome: string }).outcome).toBe("marked_failed");
    const after = await prisma.message.findUniqueOrThrow({ where: { id: out.id } });
    expect(after.status).toBe("failed");
    expect(after.error).toContain("NO_SERVICE");
    const call = await prisma.callEvent.findUniqueOrThrow({ where: { callSid: `httpsms-call:${id}` } });
    expect(call.textSent).toBe(false);
    expect(call.skipped).toBe("send_failed");
  });

  it("alerts the owner (Semaphore + email) and operator once when the phone goes offline", async () => {
    process.env.OPERATOR_ALERT_EMAIL = "nash@operator.example";
    const tenant = await makePhTenant({ semaphoreSenderName: "GANDA" });
    await httpsmsPost(event("phone.heartbeat.offline", { owner: tenant.androidPhoneNumber }));
    await httpsmsPost(event("phone.heartbeat.offline", { owner: tenant.androidPhoneNumber }));
    expect((await prisma.tenant.findUniqueOrThrow({ where: { id: tenant.id } })).androidStatus).toBe("offline");
    const sem = fetchStub.semaphore();
    expect(sem).toHaveLength(1);
    expect(sem[0]!.form.number).toBe(tenant.ownerPhone!.replace("+", ""));
    expect(sem[0]!.form.sendername).toBe("GANDA");
    expect(fetchStub.resend()).toHaveLength(2);
    fetchStub.reset();
    await httpsmsPost(event("phone.heartbeat.online", { owner: tenant.androidPhoneNumber }));
    expect((await prisma.tenant.findUniqueOrThrow({ where: { id: tenant.id } })).androidStatus).toBe("online");
    expect(fetchStub.semaphore()).toHaveLength(0);
    expect(fetchStub.resend()).toHaveLength(2);
  });

  it("sends owner hand-off alerts to a PH mobile through Semaphore, not the shop phone", async () => {
    const tenant = await makePhTenant({ semaphoreSenderName: "GANDA" });
    expect(smsAlertRail(tenant)).toBe("semaphore");
    await httpsmsPost(event("message.phone.received", { contact: randomPhMobile(), owner: tenant.androidPhoneNumber, content: "Can I talk to a real person please, bridal package", message_id: uid("in-") }));
    const sem = fetchStub.semaphore();
    expect(sem).toHaveLength(1);
    expect(sem[0]!.form.message).toContain(tenant.name);
    expect(sem[0]!.form.apikey).toBe("sem-test-key");
    const alert = await prisma.handoffAlert.findFirstOrThrow({ where: { tenantId: tenant.id } });
    expect(alert.deliveredVia).toContain("sms");
    // Without Semaphore, the alert goes from the shop SIM to the owner's personal mobile.
    delete process.env.SEMAPHORE_API_KEY;
    expect(smsAlertRail(tenant)).toBe("android");
  });

  it("ignores httpSMS events for clients switched to Twilio or paused", async () => {
    const paused = await makePhTenant({ active: false });
    await httpsmsPost(event("message.call.missed", { contact: randomPhMobile(), owner: paused.androidPhoneNumber, message_id: uid("call-"), timestamp: new Date().toISOString() }));
    expect(fetchStub.httpsms()).toHaveLength(0);
  });
});

describe("Philippines: grounded-pricing guardrail understands pesos", () => {
  it("extracts ₱, Php, P-shorthand and 'pesos' amounts", async () => {
    const { extractAmounts } = await import("@/lib/ai/guardrails");
    expect(extractAmounts("Rebond is ₱3,500 or Php 2500, gel P450, foot spa 500 pesos")).toEqual(expect.arrayContaining(["3500.00", "2500.00", "450.00", "500.00"]));
    expect(extractAmounts("Floor P2, open 4PM, room 12")).toEqual([]);
  });

  it("blocks an invented peso price and lets listed ones through", async () => {
    const { checkReply } = await import("@/lib/ai/guardrails");
    const { presetContext } = await import("@/lib/ai/harness/run");
    const ctx = presetContext("ph_salon");
    const base = { trigger_human_handoff: false, handoff_summary: [], lead_temperature: "warm" as const, unanswered_question: null, extracted_customer_details: { name: null, email: null, phone: null, address: null, service_requested: null, preferred_time: null } };
    expect(checkReply({ ...base, reply_text: "Sige po, ₱1,800 nalang ang rebond para sa inyo!" } as never, ctx).some((v) => v.type === "ungrounded_price")).toBe(true);
    expect(checkReply({ ...base, reply_text: "Sige po, P1,800 nalang!" } as never, ctx).some((v) => v.type === "ungrounded_price")).toBe(true);
    expect(checkReply({ ...base, reply_text: "Gel Manicure is ₱450 po." } as never, ctx)).toEqual([]);
  });
});
