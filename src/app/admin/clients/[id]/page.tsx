import Link from "next/link";
import { notFound } from "next/navigation";
import { DateTime } from "luxon";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { safeJsonParse } from "@/lib/json";
import { formatMoney } from "@/lib/regions";
import { getRoiStats, monthRange } from "@/lib/services/roi";
import { describeHours, isWithinBusinessHours } from "@/lib/time";
import { formatPhone } from "@/lib/phone";
import { Badge, Card, Stat } from "@/components/ui";
import { SetupCheck } from "@/components/setup-check";
import { ValueReport } from "./value-report";

export const dynamic = "force-dynamic";

export default async function ClientOverview({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ month?: string }> }) {
  const { id } = await params;
  const { month } = await searchParams;
  const tenant = await prisma.tenant.findUnique({ where: { id }, include: { _count: { select: { catalogItems: true, faqs: true } } } });
  if (!tenant) notFound();
  const offset = month === "-1" ? -1 : 0;
  const range = monthRange(tenant.timezone, offset);
  const stats = await getRoiStats(tenant.id, range.from, range.to);
  const alerts = await prisma.handoffAlert.findMany({
    where: { tenantId: tenant.id, isSandbox: false },
    orderBy: { createdAt: "desc" },
    take: 8,
    include: { conversation: { include: { contact: true } } },
  });
  const money = (n: number) => formatMoney(n, tenant.currency);
  const base = env.publicBaseUrl;
  const local = DateTime.now().setZone(tenant.timezone);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold">{tenant.name}</h1>
            {tenant.isDemo ? <Badge tone="violet">demo / sandbox</Badge> : tenant.active ? <Badge tone="green">live</Badge> : <Badge>paused</Badge>}
          </div>
          <p className="text-sm text-slate-500">
            {tenant.niche} · {tenant.country} · {tenant.timezone} · their time {local.toFormat("ccc h:mm a")} {isWithinBusinessHours(tenant) ? "(open)" : "(closed)"}
          </p>
        </div>
        <div className="flex gap-2">
          <Link href={`/admin/clients/${tenant.id}/conversations`} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
            Live conversations
          </Link>
          <Link href={`/admin/clients/${tenant.id}/edit`} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50">
            Edit settings
          </Link>
        </div>
      </div>

      <div className="flex items-center gap-2 text-sm">
        <span className="font-medium">ROI for {range.label}</span>
        <Link href={`?month=0`} className={`rounded-full px-3 py-1 ${offset === 0 ? "bg-slate-900 text-white" : "bg-slate-100"}`}>
          This month
        </Link>
        <Link href={`?month=-1`} className={`rounded-full px-3 py-1 ${offset === -1 ? "bg-slate-900 text-white" : "bg-slate-100"}`}>
          Last month
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Missed calls saved" tone="blue" value={stats.missedCallsSaved} sub={`of ${stats.missedCalls} missed · ${stats.afterHoursSaves} after hours`} />
        <Stat label="DMs answered" tone="blue" value={stats.dmsAnswered} sub={`${stats.commentsConverted} from comments`} />
        <Stat label="SMS conversations" value={stats.smsConversations} sub={`${stats.aiReplies} AI replies sent`} />
        <Stat label="Leads handed off" tone="amber" value={stats.leadsHandedOff} sub={`${stats.questionsCaptured} questions captured`} />
        <Stat label="Leads engaged" value={stats.leadsEngaged} sub={`${Math.round(tenant.closeRate * 100)}% close × ${money(tenant.avgOrderValue)}`} />
        <Stat label="Est. revenue saved" tone="green" value={money(stats.estimatedRevenue)} sub={tenant.monthlyFee ? `${(stats.estimatedRevenue / tenant.monthlyFee).toFixed(1)}x the ${money(tenant.monthlyFee)} fee` : undefined} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <ValueReport tenantId={tenant.id} />
        <Card title="Recent owner alerts">
          {alerts.length === 0 && <p className="text-sm text-slate-500">No alerts yet.</p>}
          <ul className="divide-y divide-slate-100">
            {alerts.map((a) => (
              <li key={a.id} className="py-2.5">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-medium">
                    {a.kind === "question" ? "❓" : a.kind === "loop" ? "⚠️" : "🔥"} {a.reason}
                  </span>
                  <span className="shrink-0 text-xs text-slate-500">{DateTime.fromJSDate(a.createdAt).setZone(tenant.timezone).toFormat("LLL d, h:mm a")}</span>
                </div>
                <div className="text-xs text-slate-500">
                  {a.conversation.contact.name ?? formatPhone(a.conversation.contact.phone) ?? "Customer"} · via {a.deliveredVia || "—"}
                  {a.errors && <span className="text-red-600"> · {a.errors}</span>}
                </div>
                <ul className="mt-1 text-xs text-slate-600">
                  {safeJsonParse<string[]>(a.summary, []).map((b, i) => (
                    <li key={i}>• {b}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {!tenant.isDemo && <SetupCheck tenantId={tenant.id} defaultPhone={tenant.ownerPhone ?? ""} />}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Setup: webhook URLs">
          <dl className="space-y-3 text-sm">
            {[
              ["httpSMS (Android phone) · Webhook", `${base}/api/webhooks/httpsms`],
              ["Twilio · A call comes in (POST)", `${base}/api/webhooks/twilio/voice`],
              ["Twilio · A message comes in (POST)", `${base}/api/webhooks/twilio/sms`],
              ["Meta · Callback URL (Messenger + Instagram)", `${base}/api/webhooks/meta`],
              ["Cron · follow-ups (only without SCHEDULER_MINUTES)", `${base}/api/cron/followups`],
            ].map(([label, url]) => (
              <div key={label}>
                <dt className="text-xs font-medium text-slate-500">{label}</dt>
                <dd className="break-all rounded-md bg-slate-50 px-2 py-1 font-mono text-xs">{url}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card title="Configuration snapshot">
          <dl className="grid grid-cols-[150px_1fr] gap-y-1.5 text-sm">
            {tenant.smsProvider === "android" ? (
              <>
                <dt className="text-slate-500">Shop phone (Android)</dt>
                <dd>{tenant.androidPhoneNumber ? formatPhone(tenant.androidPhoneNumber) : <span className="text-amber-600">not set</span>}</dd>
              </>
            ) : (
              <>
                <dt className="text-slate-500">Twilio number</dt>
                <dd>{tenant.twilioNumber ? formatPhone(tenant.twilioNumber) : <span className="text-amber-600">not set</span>}</dd>
                <dt className="text-slate-500">Forwards calls to</dt>
                <dd>{tenant.forwardingNumber ? formatPhone(tenant.forwardingNumber) : "— (straight to text-back)"}</dd>
              </>
            )}
            <dt className="text-slate-500">Meta Page / IG</dt>
            <dd>
              {tenant.metaPageId ?? "—"} / {tenant.instagramAccountId ?? "—"}
            </dd>
            <dt className="text-slate-500">Owner alerts</dt>
            <dd>
              {tenant.alertChannels} → {formatPhone(tenant.ownerPhone) || tenant.ownerEmail || "—"}
            </dd>
            <dt className="text-slate-500">Hours</dt>
            <dd className="text-xs">{describeHours(tenant)}</dd>
            <dt className="text-slate-500">Quiet hours</dt>
            <dd>
              {tenant.quietHoursStart}–{tenant.quietHoursEnd} (client time)
            </dd>
            <dt className="text-slate-500">Knowledge</dt>
            <dd>
              {tenant._count.catalogItems} catalog items · {tenant._count.faqs} FAQs
            </dd>
            <dt className="text-slate-500">Data retention</dt>
            <dd>{tenant.dataRetentionDays ? `${tenant.dataRetentionDays} days` : "keep forever"}</dd>
          </dl>
        </Card>
      </div>
    </div>
  );
}
