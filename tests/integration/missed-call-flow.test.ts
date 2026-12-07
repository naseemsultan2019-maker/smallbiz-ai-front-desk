import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { POST as voicePost } from "@/app/api/webhooks/twilio/voice/route";
import { POST as statusPost } from "@/app/api/webhooks/twilio/voice/status/route";
import { POST as smsPost } from "@/app/api/webhooks/twilio/sms/route";
import { makeTenant, messagesFor, randomUsPhone, stubFetch, twilioRequest, uid } from "../helpers";

const ALL_DAY = { mon: [["00:00", "23:59"]], tue: [["00:00", "23:59"]], wed: [["00:00", "23:59"]], thu: [["00:00", "23:59"]], fri: [["00:00", "23:59"]], sat: [["00:00", "23:59"]], sun: [["00:00", "23:59"]] };

describe("(a) missed call -> text-back -> 2-way AI qualification -> owner handoff", () => {
  let fetchStub: ReturnType<typeof stubFetch>;
  beforeEach(() => {
    fetchStub = stubFetch();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("runs the whole funnel through the signed Twilio webhooks", async () => {
    const tenant = await makeTenant({ forwardingNumber: "+16175550199", businessHours: ALL_DAY });
    const caller = randomUsPhone();
    const callSid = uid("CA");

    // 1. Incoming call during business hours rings the owner's phone with the configured timeout.
    const voiceRes = await voicePost(twilioRequest("/api/webhooks/twilio/voice", { CallSid: callSid, From: caller, To: tenant.twilioNumber! }));
    const voiceXml = await voiceRes.text();
    expect(voiceRes.status).toBe(200);
    // Within the 23:59-00:00 gap the route would text back immediately instead; both are valid paths.
    if (voiceXml.includes("<Dial")) {
      expect(voiceXml).toContain('timeout="20"');
      expect(voiceXml).toContain("+16175550199");
      expect(voiceXml).toContain("/api/webhooks/twilio/voice/status");

      // 2. Owner doesn't answer -> Dial action callback with DialCallStatus=no-answer -> text-back.
      const statusRes = await statusPost(
        twilioRequest("/api/webhooks/twilio/voice/status", { CallSid: callSid, From: caller, To: tenant.twilioNumber!, DialCallStatus: "no-answer" }),
      );
      expect(statusRes.status).toBe(200);
    }

    const call = await prisma.callEvent.findUniqueOrThrow({ where: { callSid } });
    expect(call.missed).toBe(true);
    expect(call.textSent).toBe(true);

    const textBack = fetchStub.twilio();
    expect(textBack).toHaveLength(1);
    expect(textBack[0]!.form.To).toBe(caller);
    expect(textBack[0]!.form.From).toBe(tenant.twilioNumber);
    expect(textBack[0]!.form.Body).toContain(tenant.name);

    // 3. Duplicate status callback (Twilio retry) must not double-text.
    await statusPost(twilioRequest("/api/webhooks/twilio/voice/status", { CallSid: callSid, From: caller, To: tenant.twilioNumber!, DialCallStatus: "no-answer" }));
    expect(fetchStub.twilio()).toHaveLength(1);

    // 4. Customer replies with a price question -> grounded AI answer from the catalog.
    fetchStub.reset();
    await smsPost(twilioRequest("/api/webhooks/twilio/sms", { MessageSid: uid("SM"), From: caller, To: tenant.twilioNumber!, Body: "hi how much is the satin slip dress?", NumMedia: "0" }));
    const priceReply = fetchStub.twilio();
    expect(priceReply).toHaveLength(1);
    expect(priceReply[0]!.form.To).toBe(caller);
    expect(priceReply[0]!.form.Body).toContain("$58");

    let convo = await prisma.conversation.findFirstOrThrow({ where: { tenantId: tenant.id, channel: "sms" } });
    expect(convo.aiEnabled).toBe(true);
    expect(convo.source).toBe("missed_call");

    // 5. Ready to buy -> AI confirms, owner gets an SMS alert with a 3-bullet summary + tap-to-call, AI pauses.
    fetchStub.reset();
    await smsPost(
      twilioRequest("/api/webhooks/twilio/sms", { MessageSid: uid("SM"), From: caller, To: tenant.twilioNumber!, Body: "Perfect, I'll take it in emerald size small. I'm Sarah. How do I pay?", NumMedia: "0" }),
    );
    const handoffCalls = fetchStub.twilio();
    const toCustomer = handoffCalls.filter((c) => c.form.To === caller);
    const toOwner = handoffCalls.filter((c) => c.form.To === "+16175550100");
    expect(toCustomer).toHaveLength(1);
    expect(toOwner).toHaveLength(1);
    const alertText = toOwner[0]!.form.Body!;
    expect(alertText.split("\n").filter((l) => l.startsWith("• "))).toHaveLength(3);
    expect(alertText).toContain(`tel:${caller}`);
    expect(alertText).toContain(`sms:${caller}`);

    convo = await prisma.conversation.findUniqueOrThrow({ where: { id: convo.id } });
    expect(convo.aiEnabled).toBe(false);
    expect(convo.status).toBe("paused");
    expect(convo.leadTemperature).toBe("hot");
    expect(convo.followUpDueAt).toBeNull();

    const alert = await prisma.handoffAlert.findFirstOrThrow({ where: { conversationId: convo.id, kind: "handoff" } });
    expect(alert.deliveredVia).toContain("sms");
    const contact = await prisma.contact.findFirstOrThrow({ where: { tenantId: tenant.id, phone: caller } });
    expect(contact.name).toBe("Sarah");

    // 6. While paused, new customer messages are recorded but the AI stays silent.
    fetchStub.reset();
    await smsPost(twilioRequest("/api/webhooks/twilio/sms", { MessageSid: uid("SM"), From: caller, To: tenant.twilioNumber!, Body: "hello?", NumMedia: "0" }));
    expect(fetchStub.twilio()).toHaveLength(0);
    const all = await messagesFor(tenant.id);
    expect(all.filter((m) => m.direction === "inbound").map((m) => m.body)).toContain("hello?");
    expect(all.filter((m) => m.status === "sent").every((m) => m.externalId)).toBe(true);
  });

  it("rejects webhooks with an invalid Twilio signature", async () => {
    const tenant = await makeTenant();
    const res = await smsPost(twilioRequest("/api/webhooks/twilio/sms", { MessageSid: uid("SM"), From: randomUsPhone(), To: tenant.twilioNumber!, Body: "hi" }, undefined, true));
    expect(res.status).toBe(403);
    expect(fetchStub.calls).toHaveLength(0);
  });

  it("texts immediately after hours and respects the per-caller cooldown", async () => {
    const tenant = await makeTenant({ businessHours: {}, cooldownMinutes: 60 });
    const caller = randomUsPhone();
    const res = await voicePost(twilioRequest("/api/webhooks/twilio/voice", { CallSid: uid("CA"), From: caller, To: tenant.twilioNumber! }));
    const xml = await res.text();
    expect(xml).toContain("<Say>");
    expect(xml).not.toContain("<Dial");
    expect(fetchStub.twilio()).toHaveLength(1);

    // Calls again 2 minutes later: logged as missed, but no second text inside the cooldown.
    const second = uid("CA");
    await voicePost(twilioRequest("/api/webhooks/twilio/voice", { CallSid: second, From: caller, To: tenant.twilioNumber! }));
    expect(fetchStub.twilio()).toHaveLength(1);
    const ev = await prisma.callEvent.findUniqueOrThrow({ where: { callSid: second } });
    expect(ev.missed).toBe(true);
    expect(ev.skipped).toBe("cooldown");
  });

  it("does not text withheld/anonymous callers", async () => {
    const tenant = await makeTenant({ businessHours: {} });
    const callSid = uid("CA");
    await voicePost(twilioRequest("/api/webhooks/twilio/voice", { CallSid: callSid, From: "+266696687", To: tenant.twilioNumber! }));
    expect(fetchStub.twilio()).toHaveLength(0);
    expect((await prisma.callEvent.findUniqueOrThrow({ where: { callSid } })).skipped).toBe("invalid_number");
  });
});
