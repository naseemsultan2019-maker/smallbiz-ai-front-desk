import { NextResponse } from "next/server";
import { z } from "zod";
import { demoGuard } from "@/lib/demo/session";
import { handle } from "@/lib/http";
import { handleComment } from "@/lib/services/meta";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const body = z.object({
  tenantId: z.string(),
  sessionId: z.string().regex(/^[a-f0-9]{8,32}$/),
  text: z.string().trim().min(1).max(300),
  name: z.string().trim().max(60).default("Sarah Miller"),
  platform: z.enum(["facebook", "instagram"]).default("instagram"),
});

/** Simulates a public comment on a post and shows the public reply + private DM the engine would send. */
export const POST = handle(async (req: Request) => {
  const input = body.parse(await req.json());
  const guard = await demoGuard(req, input.tenantId);
  if ("error" in guard) return guard.error;
  const result = await handleComment(
    guard.tenant,
    input.platform,
    { commentId: `DEMO-C-${input.sessionId}-${Date.now()}`, postId: "demo-post", fromId: `demo-commenter-${input.sessionId}`, fromName: input.name, text: input.text },
    { simulate: true },
  );
  return NextResponse.json({ result });
});
