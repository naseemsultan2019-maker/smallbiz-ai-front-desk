import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, jsonError } from "@/lib/http";
import { loadTenant, sendOutbound } from "@/lib/services/conversation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Manual reply from the operator/owner. Sending manually pauses the AI on this thread. */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const { body, keepAi } = z.object({ body: z.string().trim().min(1).max(1500), keepAi: z.boolean().default(false) }).parse(await req.json());
  const conversation = await prisma.conversation.findUnique({ where: { id }, include: { contact: true } });
  if (!conversation) return jsonError(404, "Conversation not found");
  const tenant = await loadTenant({ id: conversation.tenantId });
  if (!tenant) return jsonError(404, "Client not found");
  if (!keepAi) {
    await prisma.conversation.update({ where: { id }, data: { aiEnabled: false, status: "paused", pausedReason: "Owner replied from dashboard", followUpDueAt: null } });
  }
  const result = await sendOutbound({ tenant, conversation, contact: conversation.contact, body, sender: "owner" });
  if (!result.delivered) return jsonError(422, result.blockedReason ?? result.message.error ?? "Message could not be sent", { message: result.message });
  return NextResponse.json({ message: result.message });
});
