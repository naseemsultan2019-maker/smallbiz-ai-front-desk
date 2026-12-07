import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { POST as smsPost } from "@/app/api/webhooks/twilio/sms/route";
import { POST as voicePost } from "@/app/api/webhooks/twilio/voice/route";
import { runFollowUps } from "@/lib/services/followup";
import { makeTenant, randomUsPhone, stubFetch, twilioRequest, uid } from "../helpers";

describe("(b) STOP opt-out blocks every further text", () => {
  let fetchStub: ReturnType<typeof stubFetch>;
  beforeEach(() => {
    fetchStub = stubFetch();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("confirms STOP once, then blocks AI replies, missed-call texts and follow-ups until START", async () => {
    const tenant = await makeTenant({ businessHours: {}, cooldownMinutes: 0 });
    const customer = randomUsPhone();
    const sms = (body: string) => smsPost(twilioRequest("/api/webhooks/twilio/sms", { MessageSid: uid("SM"), From: customer, To: tenant.twilioNumber!, Body: body }));

    // A normal exchange first, so there is a pending warm-lead follow-up.
    await sms("do you ship to canada?");
    expect(fetchStub.twilio()).toHaveLength(1);
    const convo = await prisma.conversation.findFirstOrThrow({ where: { tenantId: tenant.id, contact: { phone: customer } } });

    // STOP (any case/punctuation) -> exactly one carrier-required confirmation.
    fetchStub.reset();
    await sms("Stop.");
    const confirm = fetchStub.twilio();
    expect(confirm).toHaveLength(1);
    expect(confirm[0]!.form.Body).toMatch(/unsubscribed/i);
    expect(confirm[0]!.form.Body).toMatch(/START/);
    expect(await prisma.optOut.count({ where: { tenantId: tenant.id, phone: customer } })).toBe(1);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: convo.id } })).followUpDueAt).toBeNull();

    // Further texts: recorded, never answered.
    fetchStub.reset();
    await sms("how much is the slip dress?");
    expect(fetchStub.twilio()).toHaveLength(0);

    // Missed call from the opted-out number: no text-back.
    const callSid = uid("CA");
    await voicePost(twilioRequest("/api/webhooks/twilio/voice", { CallSid: callSid, From: customer, To: tenant.twilioNumber! }));
    expect(fetchStub.twilio()).toHaveLength(0);
    expect((await prisma.callEvent.findUniqueOrThrow({ where: { callSid } })).skipped).toBe("opted_out");

    // Even a forced follow-up is blocked at the send choke point.
    await prisma.conversation.update({ where: { id: convo.id }, data: { followUpDueAt: new Date(Date.now() - 60_000), followUpSentAt: null, aiEnabled: true } });
    await runFollowUps(new Date("2026-06-10T16:00:00Z")); // noon in New York, outside quiet hours
    expect(fetchStub.twilio()).toHaveLength(0);

    // HELP still answers (carrier requirement).
    await sms("HELP");
    expect(fetchStub.twilio()).toHaveLength(1);
    expect(fetchStub.twilio()[0]!.form.Body).toContain(tenant.name);

    // START re-subscribes and the AI answers again.
    fetchStub.reset();
    await sms("START");
    expect(fetchStub.twilio()).toHaveLength(1);
    expect(await prisma.optOut.count({ where: { tenantId: tenant.id, phone: customer } })).toBe(0);
    fetchStub.reset();
    await sms("what's your return policy?");
    expect(fetchStub.twilio()).toHaveLength(1);
    expect(fetchStub.twilio()[0]!.form.Body).toMatch(/14 days/);
  });

  it("opt-outs are per tenant", async () => {
    const a = await makeTenant();
    const b = await makeTenant();
    const customer = randomUsPhone();
    await smsPost(twilioRequest("/api/webhooks/twilio/sms", { MessageSid: uid("SM"), From: customer, To: a.twilioNumber!, Body: "UNSUBSCRIBE" }));
    fetchStub.reset();
    await smsPost(twilioRequest("/api/webhooks/twilio/sms", { MessageSid: uid("SM"), From: customer, To: b.twilioNumber!, Body: "do you ship to canada?" }));
    expect(fetchStub.twilio()).toHaveLength(1);
  });

  it("ignores duplicate Twilio deliveries of the same MessageSid", async () => {
    const tenant = await makeTenant();
    const customer = randomUsPhone();
    const sid = uid("SM");
    const req = () => twilioRequest("/api/webhooks/twilio/sms", { MessageSid: sid, From: customer, To: tenant.twilioNumber!, Body: "do you ship to canada?" });
    await smsPost(req());
    await smsPost(req());
    expect(fetchStub.twilio()).toHaveLength(1);
    expect(await prisma.message.count({ where: { tenantId: tenant.id, direction: "inbound" } })).toBe(1);
  });
});
