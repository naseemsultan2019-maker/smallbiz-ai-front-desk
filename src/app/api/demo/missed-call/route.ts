import { NextResponse } from "next/server";
import { z } from "zod";
import { demoGuard, demoState, sandboxIdentity } from "@/lib/demo/session";
import { handle } from "@/lib/http";
import { processMissedCall } from "@/lib/services/sms";
import { isWithinBusinessHours } from "@/lib/time";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const body = z.object({ tenantId: z.string(), sessionId: z.string().regex(/^[a-f0-9]{8,32}$/), afterHours: z.boolean().optional() });

export const POST = handle(async (req: Request) => {
  const input = body.parse(await req.json());
  const guard = await demoGuard(req, input.tenantId);
  if ("error" in guard) return guard.error;
  const tenant = guard.tenant;
  const ids = sandboxIdentity(input.sessionId);
  const afterHours = input.afterHours ?? !isWithinBusinessHours(tenant);
  // Demo: bypass the per-caller cooldown by using a fresh CallSid and allowing repeat pitches.
  const result = await processMissedCall({
    tenant: { ...tenant, cooldownMinutes: 0 },
    callSid: `DEMO${input.sessionId}${Date.now()}`,
    from: ids.phone,
    to: tenant.twilioNumber ?? "+15550000000",
    reason: afterHours ? "after-hours" : "no-answer",
    isSandbox: true,
  });
  return NextResponse.json({ result: { sent: result.sent, skipped: result.skipped ?? null }, state: await demoState(tenant, input.sessionId) });
});
