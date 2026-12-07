import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { handle } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const includeSandbox = url.searchParams.get("sandbox") === "1";
  const filter = url.searchParams.get("filter"); // all | paused | hot
  const conversations = await prisma.conversation.findMany({
    where: {
      tenantId: id,
      ...(includeSandbox ? {} : { isSandbox: false }),
      ...(filter === "paused" ? { aiEnabled: false } : filter === "hot" ? { leadTemperature: "hot" } : {}),
    },
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: {
      contact: { select: { id: true, name: true, phone: true, psid: true, igsid: true, email: true } },
      messages: { orderBy: { createdAt: "desc" }, take: 1, select: { body: true, createdAt: true, sender: true } },
    },
  });
  return NextResponse.json({
    conversations: conversations.map((c) => ({
      id: c.id,
      channel: c.channel,
      status: c.status,
      aiEnabled: c.aiEnabled,
      pausedReason: c.pausedReason,
      leadTemperature: c.leadTemperature,
      lastIntent: c.lastIntent,
      source: c.source,
      isSandbox: c.isSandbox,
      updatedAt: c.updatedAt,
      followUpDueAt: c.followUpDueAt,
      contact: c.contact,
      lastMessage: c.messages[0] ?? null,
    })),
  });
});
