import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { GET as metaGet, POST as metaPost } from "@/app/api/webhooks/meta/route";
import { makeTenant, metaRequest, stubFetch, uid, BASE } from "../helpers";

function dm(pageId: string, psid: string, text: string, extra: Record<string, unknown> = {}) {
  return {
    object: "page",
    entry: [{ id: pageId, time: Date.now(), messaging: [{ sender: { id: psid }, recipient: { id: pageId }, timestamp: Date.now(), message: { mid: uid("m_"), text, ...extra } }] }],
  };
}

describe("(c) Messenger DM + comment-to-DM", () => {
  let fetchStub: ReturnType<typeof stubFetch>;
  beforeEach(() => {
    fetchStub = stubFetch();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("answers the webhook verification handshake only with the right token", async () => {
    const ok = await metaGet(new Request(`${BASE}/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=12345`));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("12345");
    const bad = await metaGet(new Request(`${BASE}/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=12345`));
    expect(bad.status).toBe(403);
  });

  it("rejects payloads without a valid X-Hub-Signature-256", async () => {
    const tenant = await makeTenant();
    const res = await metaPost(metaRequest(dm(tenant.metaPageId!, uid("psid"), "hi"), "wrong-secret"));
    expect(res.status).toBe(403);
    expect(fetchStub.calls).toHaveLength(0);
  });

  it("replies to a Messenger DM from the catalog and FAQ via the Send API", async () => {
    const tenant = await makeTenant();
    const psid = uid("psid");
    const res = await metaPost(metaRequest(dm(tenant.metaPageId!, psid, "hm for the satin slip dress? and do you ship to canada")));
    expect(res.status).toBe(200);
    const sends = fetchStub.graph();
    expect(sends).toHaveLength(1);
    expect(sends[0]!.url).toContain("/me/messages");
    expect(sends[0]!.json).toMatchObject({ recipient: { id: psid }, messaging_type: "RESPONSE" });
    const text = (sends[0]!.json!.message as { text: string }).text;
    expect(text).toContain("$58");

    const convo = await prisma.conversation.findFirstOrThrow({ where: { tenantId: tenant.id, channel: "messenger" } });
    expect(convo.lastCustomerMessageAt).not.toBeNull();
    const out = await prisma.message.findFirstOrThrow({ where: { conversationId: convo.id, direction: "outbound" } });
    expect(out.status).toBe("sent");
    expect(out.externalId).toMatch(/^m_out_/);
  });

  it("ignores our own echoes, but pauses the AI when the owner replies manually in Business Suite", async () => {
    const tenant = await makeTenant();
    const psid = uid("psid");
    await metaPost(metaRequest(dm(tenant.metaPageId!, psid, "do you ship to canada?")));
    expect(fetchStub.graph()).toHaveLength(1);
    const ourMid = (await prisma.message.findFirstOrThrow({ where: { tenantId: tenant.id, direction: "outbound" } })).externalId!;

    // Echo of the AI's own message (same mid + our app id) -> ignored, AI stays on.
    const echo = (mid: string, appId?: number) => ({
      object: "page",
      entry: [{ id: tenant.metaPageId!, messaging: [{ sender: { id: tenant.metaPageId! }, recipient: { id: psid }, timestamp: Date.now(), message: { mid, text: "x", is_echo: true, ...(appId ? { app_id: appId } : {}) } }] }],
    });
    await metaPost(metaRequest(echo(ourMid, 999000999)));
    let convo = await prisma.conversation.findFirstOrThrow({ where: { tenantId: tenant.id, channel: "messenger" } });
    expect(convo.aiEnabled).toBe(true);

    // Echo of a human typing in Business Suite (different mid, no/other app id) -> owner takeover.
    await metaPost(metaRequest(echo(uid("m_owner"), 263902037430900)));
    convo = await prisma.conversation.findUniqueOrThrow({ where: { id: convo.id } });
    expect(convo.aiEnabled).toBe(false);
    expect(convo.pausedReason).toBe("Owner replied manually");

    fetchStub.reset();
    await metaPost(metaRequest(dm(tenant.metaPageId!, psid, "ok thanks, how much are the hoops?")));
    expect(fetchStub.graph()).toHaveLength(0);
  });

  it("never sends outside Meta's 24-hour window", async () => {
    const tenant = await makeTenant();
    const psid = uid("psid");
    await metaPost(metaRequest(dm(tenant.metaPageId!, psid, "do you ship to canada?")));
    const convo = await prisma.conversation.findFirstOrThrow({ where: { tenantId: tenant.id, channel: "messenger" } });
    await prisma.conversation.update({
      where: { id: convo.id },
      data: { lastCustomerMessageAt: new Date(Date.now() - 25 * 3600_000), followUpDueAt: new Date(Date.now() - 1000), followUpSentAt: null },
    });
    fetchStub.reset();
    const { runFollowUps } = await import("@/lib/services/followup");
    const summary = await runFollowUps(new Date("2026-06-10T16:00:00Z"));
    expect(fetchStub.graph()).toHaveLength(0);
    expect(summary).toBeTruthy();
  });

  it("acknowledges a thumbs-up sticker once without looping", async () => {
    const tenant = await makeTenant();
    const psid = uid("psid");
    await metaPost(metaRequest(dm(tenant.metaPageId!, psid, "do you ship to canada?")));
    fetchStub.reset();
    const like = () => ({
      object: "page",
      entry: [{ id: tenant.metaPageId!, messaging: [{ sender: { id: psid }, recipient: { id: tenant.metaPageId! }, timestamp: Date.now(), message: { mid: uid("m_"), attachments: [{ type: "image", payload: { url: "https://cdn.example/like.png", sticker_id: 369239263222822 } }] } }] }],
    });
    await metaPost(metaRequest(like()));
    expect(fetchStub.graph()).toHaveLength(1);
    await metaPost(metaRequest(like()));
    expect(fetchStub.graph()).toHaveLength(1);
  });

  it("comment-to-DM: keyword comment gets a varied public reply and an instant Private Reply DM", async () => {
    const tenant = await makeTenant();
    const comment = (id: string, text: string, name = "Ashley Brown") => ({
      object: "page",
      entry: [
        {
          id: tenant.metaPageId!,
          time: Date.now(),
          changes: [{ field: "feed", value: { item: "comment", verb: "add", comment_id: id, post_id: "post_1", message: text, from: { id: uid("user"), name } } }],
        },
      ],
    });

    const c1 = uid("cmt");
    await metaPost(metaRequest(comment(c1, "hm for the slip dress? 😍")));
    const calls = fetchStub.graph();
    expect(calls).toHaveLength(2);
    const publicReply = calls.find((c) => c.url.includes(`/${c1}/comments`));
    const privateReply = calls.find((c) => c.url.includes("/me/messages"));
    expect(publicReply).toBeTruthy();
    expect(privateReply!.json).toMatchObject({ recipient: { comment_id: c1 } });
    const dmText = (privateReply!.json!.message as { text: string }).text;
    expect(dmText).toContain("Ashley");
    expect(dmText).toContain("$58");

    const ev = await prisma.commentEvent.findUniqueOrThrow({ where: { commentId: c1 } });
    expect(ev.dmSent).toBe(true);
    expect(ev.matchedKeyword).toBe("hm");

    // Second matching comment gets a different public wording (no immediate repeat).
    fetchStub.reset();
    const c2 = uid("cmt");
    await metaPost(metaRequest(comment(c2, "price?", "Brandon Lee")));
    const second = fetchStub.graph().find((c) => c.url.includes(`/${c2}/comments`));
    expect((second!.json as { message: string }).message).not.toBe((publicReply!.json as { message: string }).message);

    // Webhook retry of the same comment -> nothing sent twice.
    fetchStub.reset();
    await metaPost(metaRequest(comment(c2, "price?", "Brandon Lee")));
    expect(fetchStub.graph()).toHaveLength(0);

    // Non-matching comment -> logged, no reply.
    const c3 = uid("cmt");
    await metaPost(metaRequest(comment(c3, "love this color!")));
    expect(fetchStub.graph()).toHaveLength(0);
    expect((await prisma.commentEvent.findUniqueOrThrow({ where: { commentId: c3 } })).matchedKeyword).toBeNull();
  });

  it("Instagram comments reply via /replies and DMs go to the IGSID", async () => {
    const tenant = await makeTenant();
    const cid = uid("igc");
    await metaPost(
      metaRequest({
        object: "instagram",
        entry: [{ id: tenant.instagramAccountId!, time: Date.now(), changes: [{ field: "comments", value: { id: cid, text: "how much?", from: { id: uid("igu"), username: "zoe.styles" }, media: { id: "media_1" } } }] }],
      }),
    );
    const calls = fetchStub.graph();
    expect(calls.some((c) => c.url.includes(`/${cid}/replies`))).toBe(true);
    expect(calls.some((c) => c.url.includes("/me/messages") && (c.json!.recipient as { comment_id?: string }).comment_id === cid)).toBe(true);

    fetchStub.reset();
    const igsid = uid("igsid");
    await metaPost(
      metaRequest({
        object: "instagram",
        entry: [{ id: tenant.instagramAccountId!, messaging: [{ sender: { id: igsid }, recipient: { id: tenant.instagramAccountId! }, timestamp: Date.now(), message: { mid: uid("ig_m"), text: "what's your return policy?" } }] }],
      }),
    );
    const send = fetchStub.graph();
    expect(send).toHaveLength(1);
    expect(send[0]!.json).toMatchObject({ recipient: { id: igsid } });
  });
});
