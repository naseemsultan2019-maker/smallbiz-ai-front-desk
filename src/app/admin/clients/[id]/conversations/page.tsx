import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { ConversationMonitor } from "./conversation-monitor";

export const dynamic = "force-dynamic";

export default async function ConversationsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ c?: string }> }) {
  const { id } = await params;
  const { c } = await searchParams;
  const tenant = await prisma.tenant.findUnique({ where: { id }, select: { id: true, name: true, timezone: true, isDemo: true } });
  if (!tenant) notFound();
  return <ConversationMonitor tenant={tenant} initialConversationId={c ?? null} operatorTimezone={process.env.OPERATOR_TIMEZONE?.trim() || "Asia/Manila"} />;
}
