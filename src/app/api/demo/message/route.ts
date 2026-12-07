import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { demoGuard, demoState, sandboxIdentity } from "@/lib/demo/session";
import { handle } from "@/lib/http";
import { handleMessagingEvent } from "@/lib/services/meta";
import { handleInboundSms } from "@/lib/services/sms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const body = z.object({
  tenantId: z.string(),
  sessionId: z.string().regex(/^[a-f0-9]{8,32}$/),
  channel: z.enum(["sms", "messenger"]),
  text: z.string().trim().max(1000).default(""),
  attachment: z.enum(["photo", "like", "voice"]).optional(),
});

/** Sends a simulated customer message through the REAL inbound pipelines (compliance, guardrails, AI, handoff). */
export const POST = handle(async (req: Request) => {
  const input = body.parse(await req.json());
  const guard = await demoGuard(req, input.tenantId);
  if ("error" in guard) return guard.error;
  const tenant = guard.tenant;
  const ids = sandboxIdentity(input.sessionId);

  if (input.channel === "sms") {
    // Ensure the demo SMS conversation is flagged sandbox before the pipeline creates it.
    const contact = await prisma.contact.upsert({ where: { tenantId_phone: { tenantId: tenant.id, phone: ids.phone } }, create: { tenantId: tenant.id, phone: ids.phone }, update: {} });
    await prisma.conversation.upsert({
      where: { tenantId_contactId_channel: { tenantId: tenant.id, contactId: contact.id, channel: "sms" } },
      create: { tenantId: tenant.id, contactId: contact.id, channel: "sms", isSandbox: true },
      update: {},
    });
    await handleInboundSms({ tenant, from: ids.phone, body: input.text, numMedia: input.attachment === "photo" ? 1 : 0, messageSid: `DEMO-SM-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, isSandbox: true });
  } else {
    const contact = await prisma.contact.upsert({ where: { tenantId_psid: { tenantId: tenant.id, psid: ids.psid } }, create: { tenantId: tenant.id, psid: ids.psid }, update: {} });
    await prisma.conversation.upsert({
      where: { tenantId_contactId_channel: { tenantId: tenant.id, contactId: contact.id, channel: "messenger" } },
      create: { tenantId: tenant.id, contactId: contact.id, channel: "messenger", isSandbox: true },
      update: {},
    });
    const attachments =
      input.attachment === "photo"
        ? [{ type: "image", payload: { url: "https://example.com/demo-photo.jpg" } }]
        : input.attachment === "like"
          ? [{ type: "image", payload: { url: "https://example.com/like.png", sticker_id: 369239263222822 } }]
          : input.attachment === "voice"
            ? [{ type: "audio", payload: { url: "https://example.com/voice.mp4" } }]
            : undefined;
    await handleMessagingEvent(
      tenant,
      "page",
      tenant.metaPageId ?? "demo-page",
      {
        sender: { id: ids.psid },
        recipient: { id: tenant.metaPageId ?? "demo-page" },
        timestamp: Date.now(),
        message: { mid: `DEMO-MID-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ...(input.text ? { text: input.text } : {}), ...(attachments ? { attachments } : {}) },
      },
      { isSandbox: true },
    );
  }
  return NextResponse.json(await demoState(tenant, input.sessionId));
});
