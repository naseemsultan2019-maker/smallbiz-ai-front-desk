import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { GET as health } from "@/app/api/health/route";
import { POST as httpsmsPost } from "@/app/api/webhooks/httpsms/route";
import { POST as smsPost } from "@/app/api/webhooks/twilio/sms/route";
import { POST as messageStatusPost } from "@/app/api/webhooks/twilio/message-status/route";
import { POST as voicePost } from "@/app/api/webhooks/twilio/voice/route";
import { signHttpSmsJwt } from "@/lib/messaging/httpsms";
import { getOrCreateContact, getOrCreateConversation, recordInbound } from "@/lib/services/conversation";
import { systemChecks, tenantChecks } from "@/lib/services/diagnostics";
import { maybeAutoResume, queueReply, recoverMissedReplies } from "@/lib/services/reply-queue";
import { lastRun, runScheduledJobs } from "@/lib/services/scheduler";
import { BASE, makeTenant, messagesFor, randomUsPhone, stubFetch, twilioRequest, uid } from "../helpers";

const HOUR = 3600_000;
const day = [["00:00", "23:59"]];
const ALL_DAY = { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day };

describe("replies survive bursts, slow AI, crashes and handoffs", () => {
  let fetchStub: ReturnType<typeof stubFetch>;
  beforeEach(() => {
    fetchStub = stubFetch();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env.REPLY_DEBOUNCE_MS = "10";
    delete process.env.RESEND_API_KEY;
    delete process.env.OPERATOR_ALERT_EMAIL;
  });

  const text = (tenant: { twilioNumber: string | null }, from: string, body: string) =>
    smsPost(twilioRequest("/api/webhooks/twilio/sms", { MessageSid: uid("SM"), From: from, To: tenant.twilioNumber!, Body: body, NumMedia: "0" }));

  async function inbound(tenant: Awaited<ReturnType<typeof makeTenant>>, phone: string, body: string) {
    const contact = await getOrCreateContact(tenant.id, { phone });
    const conversation = await getOrCreateConversation(tenant.id, contact.id, "sms");
    const message = (await recordInbound({ tenantId: tenant.id, conversation, body, externalId: uid("SM") }))!;
    return { conversation, message };
  }

  it("answers three quick texts once, using all of them", async () => {
    process.env.REPLY_DEBOUNCE_MS = "600";
    const tenant = await makeTenant();
    const from = randomUsPhone();
    const first = text(tenant, from, "hi");
    await new Promise((r) => setTimeout(r, 120));
    const second = text(tenant, from, "how much is the satin slip dress");
    await new Promise((r) => setTimeout(r, 120));
    await Promise.all([first, second, text(tenant, from, "thanks!")]);
    expect(fetchStub.twilio()).toHaveLength(1);
    expect(fetchStub.twilio()[0]!.form.Body).toContain("$58");
    const convo = await prisma.conversation.findFirstOrThrow({ where: { tenantId: tenant.id } });
    expect(convo.awaitingReplyId).toBeNull();
    expect(convo.handledInboundAt).not.toBeNull();
  });

  it("acknowledges the webhook without waiting for the answer", async () => {
    const tenant = await makeTenant();
    const { conversation, message } = await inbound(tenant, randomUsPhone(), "how much are the gold hoop earrings?");
    let deferred: (() => Promise<void>) | undefined;
    const result = await queueReply({
      tenant,
      conversationId: conversation.id,
      messageId: message.id,
      defer: async (task) => {
        deferred = task;
      },
    });
    expect(result).toBeNull();
    expect(fetchStub.twilio()).toHaveLength(0);
    await deferred!();
    expect(fetchStub.twilio()[0]!.form.Body).toContain("$24");
  });

  it("stays quiet when the owner took over during the wait", async () => {
    const tenant = await makeTenant();
    const { conversation, message } = await inbound(tenant, randomUsPhone(), "hello");
    let deferred: (() => Promise<void>) | undefined;
    await queueReply({ tenant, conversationId: conversation.id, messageId: message.id, defer: async (task) => void (deferred = task) });
    await prisma.conversation.update({ where: { id: conversation.id }, data: { aiEnabled: false } });
    await deferred!();
    expect(fetchStub.twilio()).toHaveLength(0);
  });

  it("recovers a reply lost in a crash exactly once, but not an hour late", async () => {
    const tenant = await makeTenant();
    const lost = await inbound(tenant, randomUsPhone(), "how much is the satin slip dress?");
    const stale = await inbound(tenant, randomUsPhone(), "how much is the satin slip dress?");
    const now = new Date();
    const owe = (id: string, messageId: string, ageMs: number) =>
      prisma.conversation.update({ where: { id }, data: { awaitingReplyId: messageId, awaitingReplyAt: new Date(now.getTime() - ageMs), replyClaimedAt: new Date(now.getTime() - ageMs) } });
    await owe(lost.conversation.id, lost.message.id, 5 * 60_000);
    await owe(stale.conversation.id, stale.message.id, 2 * HOUR);

    const runs = await Promise.all([recoverMissedReplies(now), recoverMissedReplies(now)]);
    expect(runs[0]!.recovered + runs[1]!.recovered).toBe(1);
    expect(fetchStub.twilio()).toHaveLength(1);
    expect(fetchStub.twilio()[0]!.form.Body).toContain("$58");
    expect((await recoverMissedReplies(now)).recovered).toBe(0);
  });

  it("does not repeat an answer that went out just before the crash", async () => {
    const tenant = await makeTenant();
    const from = randomUsPhone();
    await text(tenant, from, "how much is the satin slip dress?");
    expect(fetchStub.twilio()).toHaveLength(1);
    const convo = await prisma.conversation.findFirstOrThrow({ where: { tenantId: tenant.id } });
    const message = await prisma.message.findFirstOrThrow({ where: { conversationId: convo.id, direction: "inbound" } });
    const now = new Date();
    await prisma.conversation.update({ where: { id: convo.id }, data: { awaitingReplyId: message.id, awaitingReplyAt: new Date(now.getTime() - 5 * 60_000), replyClaimedAt: null } });
    const summary = await recoverMissedReplies(now);
    expect(summary).toMatchObject({ recovered: 0, alreadyAnswered: 1 });
    expect(fetchStub.twilio()).toHaveLength(1);
  });

  it("turns the AI back on after a quiet day, except after safety stops and manual switch-offs", async () => {
    const tenant = await makeTenant({ autoResumeHours: 24 });
    const now = new Date();
    const { conversation } = await inbound(tenant, randomUsPhone(), "hello");
    const paused = (reason: string, hoursAgo: number) => {
      const at = new Date(now.getTime() - hoursAgo * HOUR);
      return prisma.conversation.update({ where: { id: conversation.id }, data: { aiEnabled: false, status: "paused", pausedReason: reason, handoffAt: at, lastInboundAt: at, lastOutboundAt: at } });
    };
    expect(await maybeAutoResume(tenant, await paused("Ready to buy", 5), now)).toBe(false);
    expect(await maybeAutoResume(tenant, await paused("AI switched off manually by operator", 48), now)).toBe(false);
    expect(await maybeAutoResume(tenant, await paused("Possible auto-reply loop", 48), now)).toBe(false);
    expect(await maybeAutoResume({ id: tenant.id, autoResumeHours: 0 }, await paused("Ready to buy", 48), now)).toBe(false);
    expect(await maybeAutoResume(tenant, await paused("Ready to buy", 48), now)).toBe(true);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } })).aiEnabled).toBe(true);
  });

  it("a returning customer is answered again the day after a handoff", async () => {
    const tenant = await makeTenant();
    const from = randomUsPhone();
    await text(tenant, from, "hi");
    const old = new Date(Date.now() - 48 * HOUR);
    await prisma.conversation.updateMany({ where: { tenantId: tenant.id }, data: { aiEnabled: false, status: "paused", pausedReason: "Ready to buy", handoffAt: old, lastInboundAt: old, lastOutboundAt: old } });
    fetchStub.reset();
    await text(tenant, from, "how much are the gold hoop earrings?");
    expect(fetchStub.twilio()).toHaveLength(1);
    expect(fetchStub.twilio()[0]!.form.Body).toContain("$24");
  });

  it("records a carrier refusal and stops counting the call as texted back", async () => {
    const tenant = await makeTenant({ businessHours: {} });
    const callSid = uid("CA");
    await voicePost(twilioRequest("/api/webhooks/twilio/voice", { CallSid: callSid, From: randomUsPhone(), To: tenant.twilioNumber! }));
    const callback = new URL(fetchStub.twilio()[0]!.form.StatusCallback!);
    expect(callback.origin).toBe(BASE);
    const path = callback.pathname + callback.search;
    const failed = { MessageSid: uid("SM"), MessageStatus: "undelivered", ErrorCode: "30034" };
    expect((await messageStatusPost(twilioRequest(path, failed, undefined, true))).status).toBe(403);
    expect((await prisma.callEvent.findUniqueOrThrow({ where: { callSid } })).textSent).toBe(true);

    expect((await messageStatusPost(twilioRequest(path, { ...failed, MessageStatus: "delivered" }))).status).toBe(204);
    expect((await messageStatusPost(twilioRequest(path, failed))).status).toBe(204);
    const message = (await messagesFor(tenant.id)).find((m) => m.direction === "outbound" && m.externalId)!;
    expect(message.status).toBe("failed");
    expect(message.error).toContain("30034");
    expect(await prisma.callEvent.findUniqueOrThrow({ where: { callSid } })).toMatchObject({ textSent: false, skipped: "send_failed" });
  });

  it("emails the owner and operator once when an alert text never arrives", async () => {
    process.env.RESEND_API_KEY = "re_test";
    process.env.OPERATOR_ALERT_EMAIL = "operator@agency.example";
    const tenant = await makeTenant({ ownerEmail: "owner@shop.example", alertChannels: ["sms"] });
    await text(tenant, randomUsPhone(), "I'll take the satin slip dress in emerald. I'm Sarah. How do I pay?");
    const alertText = fetchStub.twilio().find((c) => c.form.To === "+16175550100")!;
    const callback = new URL(alertText.form.StatusCallback!);
    const fail = () => messageStatusPost(twilioRequest(callback.pathname + callback.search, { MessageSid: "SM1", MessageStatus: "failed", ErrorCode: "30003" }));
    await fail();
    await fail();
    expect(fetchStub.resend().map((c) => String(c.json!.to))).toEqual(expect.arrayContaining(["owner@shop.example", "operator@agency.example"]));
    expect(fetchStub.resend()).toHaveLength(2);
    const alert = await prisma.handoffAlert.findFirstOrThrow({ where: { tenantId: tenant.id } });
    expect(alert.deliveredVia).toBe("email");
    expect(alert.errors).toContain("30003");
  });

  it("never dials back the line that forwarded the call, and only promises a text it sent", async () => {
    const tenant = await makeTenant({ forwardingNumber: "+16175550199", businessHours: ALL_DAY });
    const call = async (params: Record<string, string>) =>
      (await voicePost(twilioRequest("/api/webhooks/twilio/voice", { CallSid: uid("CA"), To: tenant.twilioNumber!, ...params }))).text();
    const forwarded = await call({ From: randomUsPhone(), ForwardedFrom: "+16175550199" });
    expect(forwarded).not.toContain("<Dial");
    expect(forwarded).toContain("sent you a text message");
    expect(fetchStub.twilio()).toHaveLength(1);
    const hidden = await call({ From: "anonymous", ForwardedFrom: "+16175550199" });
    expect(hidden).not.toContain("just sent you a text");
    expect(fetchStub.twilio()).toHaveLength(1);
  });

  it("the timer runs every job, remembers when, and purges once a day", async () => {
    const now = new Date();
    const first = await runScheduledJobs({ now, purge: "daily" });
    expect(first.purged).not.toBeNull();
    expect((await lastRun())!.getTime()).toBe(now.getTime());
    expect((await runScheduledJobs({ now: new Date(now.getTime() + HOUR), purge: "daily" })).purged).toBeNull();
    expect((await runScheduledJobs({ now: new Date(now.getTime() + 21 * HOUR), purge: "daily" })).purged).not.toBeNull();
  });

  it("the keep-awake address answers without touching the database", async () => {
    const spy = vi.spyOn(prisma.tenant, "findFirst");
    expect(await health().json()).toEqual({ ok: true });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("setup check", () => {
  let fetchStub: ReturnType<typeof stubFetch>;
  beforeEach(() => {
    fetchStub = stubFetch();
  });
  afterEach(() => vi.unstubAllGlobals());

  const android = () =>
    makeTenant({
      country: "PH",
      timezone: "Asia/Manila",
      smsProvider: "android",
      twilioNumber: null,
      twilioAccountSid: null,
      twilioAuthToken: null,
      metaPageId: null,
      metaPageAccessToken: null,
      androidPhoneNumber: `+63917${Math.floor(1_000_000 + Math.random() * 8_999_999)}`,
      httpsmsApiKey: "hs-key",
      httpsmsWebhookKey: "right-key",
      ownerPhone: "+639181112222",
    });

  const heartbeat = (owner: string, key: string) =>
    httpsmsPost(
      new Request(`${BASE}/api/webhooks/httpsms`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Event-Type": "phone.heartbeat.online", Authorization: `Bearer ${signHttpSmsJwt(key)}` },
        body: JSON.stringify({ id: uid("evt"), type: "phone.heartbeat.online", time: new Date().toISOString(), data: { owner } }),
      }),
    );

  it("tells apart a silent phone, a wrong signing key and a working phone, and sends nothing", async () => {
    const tenant = await android();
    const phone = async () => (await tenantChecks(tenant)).find((c) => c.id === "android")!;
    expect((await phone()).status).toBe("todo");
    await heartbeat(tenant.androidPhoneNumber!, "wrong-key");
    expect(await phone()).toMatchObject({ status: "fail", detail: expect.stringContaining("signing key") });
    await heartbeat(tenant.androidPhoneNumber!, "right-key");
    expect((await phone()).status).toBe("ok");
    expect(fetchStub.calls).toHaveLength(0);
  });

  it("explains a Twilio number that points somewhere else", async () => {
    const tenant = await makeTenant({ metaPageId: null, metaPageAccessToken: null });
    vi.stubGlobal("fetch", async () => Response.json({ incoming_phone_numbers: [{ voice_url: "https://demo.twilio.com/", sms_url: `${BASE}/api/webhooks/twilio/sms` }] }));
    const checks = await tenantChecks(tenant);
    expect(checks.find((c) => c.id === "twilio")).toMatchObject({ status: "fail", detail: expect.stringContaining("/api/webhooks/twilio/voice") });
    expect(checks.find((c) => c.id === "twilio-sms")!.status).toBe("ok");
  });

  it("reports a provider outage as a failed check instead of crashing", async () => {
    const tenant = await makeTenant();
    vi.stubGlobal("fetch", async () => {
      throw new Error("network down");
    });
    const checks = await tenantChecks(tenant);
    expect(checks.find((c) => c.id === "twilio")).toMatchObject({ status: "fail", detail: expect.stringContaining("network down") });
    expect(checks.find((c) => c.id === "page")!.status).toBe("fail");
  });

  it("system check works with nothing configured", async () => {
    const checks = await systemChecks();
    expect(checks.find((c) => c.id === "ai")!.status).toBe("warn");
    expect(checks.find((c) => c.id === "url")!.status).toBe("ok");
  });
});
