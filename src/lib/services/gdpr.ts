import { prisma } from "../db";
import { safeJsonParse } from "../json";

/** Data-subject access export (GDPR Art. 15 / UK GDPR) for one contact of one tenant. */
export async function exportContactData(tenantId: string, contactId: string) {
  const contact = await prisma.contact.findFirst({
    where: { id: contactId, tenantId },
    include: { conversations: { include: { messages: { orderBy: { createdAt: "asc" } }, handoffAlerts: true } } },
  });
  if (!contact) return null;
  const optOut = contact.phone ? await prisma.optOut.findUnique({ where: { tenantId_phone: { tenantId, phone: contact.phone } } }) : null;
  return {
    exportedAt: new Date().toISOString(),
    contact: {
      id: contact.id,
      name: contact.name,
      email: contact.email,
      phone: contact.phone,
      messengerId: contact.psid,
      instagramId: contact.igsid,
      details: safeJsonParse(contact.details, {}),
      createdAt: contact.createdAt,
    },
    optedOut: optOut ? { keyword: optOut.keyword, at: optOut.createdAt } : null,
    conversations: contact.conversations.map((c) => ({
      channel: c.channel,
      createdAt: c.createdAt,
      leadTemperature: c.leadTemperature,
      messages: c.messages.map((m) => ({ at: m.createdAt, direction: m.direction, from: m.sender, text: m.body, status: m.status })),
      ownerAlerts: c.handoffAlerts.map((a) => ({ at: a.createdAt, reason: a.reason, summary: safeJsonParse(a.summary, []) })),
    })),
  };
}

/**
 * Right to erasure. Deletes the contact, conversations, messages and alerts (cascade).
 * The opt-out row is intentionally KEPT (minimal: phone + date) so we never text them again,
 * which is a legitimate-interest / legal-obligation retention.
 */
export async function eraseContact(tenantId: string, contactId: string): Promise<boolean> {
  const contact = await prisma.contact.findFirst({ where: { id: contactId, tenantId } });
  if (!contact) return false;
  await prisma.$transaction([
    prisma.callEvent.deleteMany({ where: { tenantId, fromPhone: contact.phone ?? "__none__" } }),
    prisma.commentEvent.deleteMany({ where: { tenantId, fromId: { in: [contact.psid, contact.igsid].filter((v): v is string => !!v) } } }),
    prisma.contact.delete({ where: { id: contact.id } }),
  ]);
  return true;
}

/** Retention purge: removes messages, call/comment logs and idle contacts older than each tenant's `dataRetentionDays`. */
export async function purgeExpiredData(now: Date = new Date()): Promise<{ tenants: number; messages: number; contacts: number; calls: number; comments: number }> {
  const tenants = await prisma.tenant.findMany({ select: { id: true, dataRetentionDays: true } });
  const totals = { tenants: tenants.length, messages: 0, contacts: 0, calls: 0, comments: 0 };
  for (const t of tenants) {
    if (t.dataRetentionDays <= 0) continue;
    const cutoff = new Date(now.getTime() - t.dataRetentionDays * 86_400_000);
    totals.messages += (await prisma.message.deleteMany({ where: { tenantId: t.id, createdAt: { lt: cutoff } } })).count;
    totals.calls += (await prisma.callEvent.deleteMany({ where: { tenantId: t.id, createdAt: { lt: cutoff } } })).count;
    totals.comments += (await prisma.commentEvent.deleteMany({ where: { tenantId: t.id, createdAt: { lt: cutoff } } })).count;
    totals.contacts += (
      await prisma.contact.deleteMany({ where: { tenantId: t.id, updatedAt: { lt: cutoff }, conversations: { none: { updatedAt: { gte: cutoff } } } } })
    ).count;
  }
  return totals;
}
