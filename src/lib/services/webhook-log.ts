import { prisma } from "../db";
import { errorMessage, safeJsonParse } from "../json";

export type WebhookSource = "httpsms";

export interface WebhookSeen {
  at: string;
  outcome: string;
}

const key = (source: WebhookSource, tenantId: string) => `webhook:${source}:${tenantId}`;

/** Remembers the latest webhook per client. Never throws: a diagnostics write must not cost a customer their reply. */
export async function rememberWebhook(source: WebhookSource, tenantId: string, outcome: string, at: Date = new Date()): Promise<void> {
  const value = JSON.stringify({ at: at.toISOString(), outcome } satisfies WebhookSeen);
  try {
    await prisma.systemState.upsert({ where: { key: key(source, tenantId) }, create: { key: key(source, tenantId), value }, update: { value } });
  } catch (err) {
    console.error("[webhook-log] could not save", errorMessage(err));
  }
}

export async function lastWebhook(source: WebhookSource, tenantId: string): Promise<WebhookSeen | null> {
  const row = await prisma.systemState.findUnique({ where: { key: key(source, tenantId) } });
  return row ? safeJsonParse<WebhookSeen | null>(row.value, null) : null;
}
