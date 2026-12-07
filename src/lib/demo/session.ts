import { createHash, randomBytes } from "node:crypto";
import { prisma } from "../db";
import { safeJsonParse } from "../json";
import { clientIp, rateLimit } from "../rate-limit";
import { loadTenant, type TenantWithData } from "../services/conversation";
import { jsonError } from "../http";

export function newSessionId(): string {
  return randomBytes(9).toString("hex");
}

/** Fictional per-session identities so every demo run starts a fresh, isolated conversation. */
export function sandboxIdentity(sessionId: string) {
  const digits = BigInt(`0x${createHash("sha256").update(sessionId).digest("hex").slice(0, 12)}`) % 10_000_000n;
  return { phone: `+1555${digits.toString().padStart(7, "0")}`, psid: `demo-psid-${sessionId}`, igsid: `demo-igsid-${sessionId}` };
}

export async function demoGuard(req: Request, tenantId: string | undefined): Promise<{ tenant: TenantWithData } | { error: Response }> {
  const rl = rateLimit(`demo:${clientIp(req)}`, 40, 60_000);
  if (!rl.ok) return { error: jsonError(429, `Slow down a little — try again in ${rl.retryAfterSec}s`) };
  if (!tenantId) return { error: jsonError(400, "tenantId is required") };
  const tenant = await loadTenant({ id: tenantId });
  // The demo can only ever touch demo tenants (never a real client's data or phone numbers).
  if (!tenant || !tenant.isDemo) return { error: jsonError(404, "Demo business not found") };
  return { tenant };
}

/** Snapshot of a demo session: both conversations (sms + messenger), alerts and AI state. */
export async function demoState(tenant: TenantWithData, sessionId: string) {
  const ids = sandboxIdentity(sessionId);
  const contacts = await prisma.contact.findMany({
    where: { tenantId: tenant.id, OR: [{ phone: ids.phone }, { psid: ids.psid }] },
    include: {
      conversations: {
        include: { messages: { orderBy: { createdAt: "asc" } }, handoffAlerts: { orderBy: { createdAt: "desc" } } },
      },
    },
  });
  const conversations = contacts.flatMap((c) => c.conversations);
  const pick = (channel: string) => conversations.find((c) => c.channel === channel) ?? null;
  const shape = (c: (typeof conversations)[number] | null) =>
    c && {
      id: c.id,
      aiEnabled: c.aiEnabled,
      status: c.status,
      pausedReason: c.pausedReason,
      leadTemperature: c.leadTemperature,
      lastIntent: c.lastIntent,
      followUpDueAt: c.followUpDueAt,
      messages: c.messages.map((m) => ({ id: m.id, direction: m.direction, sender: m.sender, body: m.body, status: m.status, createdAt: m.createdAt, meta: safeJsonParse(m.meta, {}) })),
    };
  const alerts = conversations
    .flatMap((c) => c.handoffAlerts.map((a) => ({ ...a, channel: c.channel, summary: safeJsonParse<string[]>(a.summary, []) })))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const contact = contacts.find((c) => c.phone === ids.phone) ?? contacts[0] ?? null;
  return {
    identity: ids,
    sms: shape(pick("sms")),
    messenger: shape(pick("messenger")),
    alerts,
    lead: contact ? { name: contact.name, email: contact.email, details: safeJsonParse<Record<string, string | null>>(contact.details, {}) } : null,
  };
}

export async function cleanupOldProspects(): Promise<void> {
  await prisma.tenant.deleteMany({ where: { isDemo: true, slug: { startsWith: "prospect-" }, createdAt: { lt: new Date(Date.now() - 48 * 3600_000) } } });
}
