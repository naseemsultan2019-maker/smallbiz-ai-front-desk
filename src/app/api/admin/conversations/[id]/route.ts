import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, jsonError } from "@/lib/http";
import { safeJsonParse } from "@/lib/json";
import { isWithinMetaWindow } from "@/lib/messaging/meta";
import { isOptedOut } from "@/lib/compliance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const c = await prisma.conversation.findUnique({
    where: { id },
    include: {
      contact: true,
      tenant: { select: { id: true, name: true, timezone: true } },
      messages: { orderBy: { createdAt: "asc" }, take: 500 },
      handoffAlerts: { orderBy: { createdAt: "desc" }, take: 10 },
    },
  });
  if (!c) return jsonError(404, "Conversation not found");
  return NextResponse.json({
    conversation: {
      ...c,
      contact: { ...c.contact, details: safeJsonParse(c.contact.details, {}) },
      optedOut: c.contact.phone ? await isOptedOut(c.tenantId, c.contact.phone) : false,
      metaWindowOpen: c.channel === "sms" ? null : isWithinMetaWindow(c.lastCustomerMessageAt),
      messages: c.messages.map((m) => ({ ...m, meta: safeJsonParse(m.meta, {}) })),
      handoffAlerts: c.handoffAlerts.map((a) => ({ ...a, summary: safeJsonParse<string[]>(a.summary, []) })),
    },
  });
});

const patchSchema = z.object({
  aiEnabled: z.boolean().optional(),
  status: z.enum(["active", "paused", "closed"]).optional(),
  leadTemperature: z.enum(["cold", "warm", "hot"]).optional(),
});

export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const body = patchSchema.parse(await req.json());
  const existing = await prisma.conversation.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return jsonError(404, "Conversation not found");
  const data: Record<string, unknown> = { ...body };
  if (body.aiEnabled === true) Object.assign(data, { status: body.status ?? "active", pausedReason: null });
  if (body.aiEnabled === false) Object.assign(data, { status: body.status ?? "paused", pausedReason: "Paused manually by operator", followUpDueAt: null });
  const conversation = await prisma.conversation.update({ where: { id }, data });
  return NextResponse.json({ conversation });
});
