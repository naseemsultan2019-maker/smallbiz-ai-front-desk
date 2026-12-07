import Link from "next/link";
import { DateTime } from "luxon";
import { prisma } from "@/lib/db";
import { Badge, Stat } from "@/components/ui";
import { formatMoney } from "@/lib/regions";
import { getRoiStats, monthRange } from "@/lib/services/roi";
import { isWithinBusinessHours } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function AdminHome() {
  const tenants = await prisma.tenant.findMany({
    orderBy: [{ isDemo: "asc" }, { name: "asc" }],
    where: { NOT: { slug: { startsWith: "prospect-" } } },
    include: { _count: { select: { conversations: { where: { aiEnabled: false, isSandbox: false } } } } },
  });
  const rows = await Promise.all(
    tenants.map(async (t) => {
      const range = monthRange(t.timezone, 0);
      return { t, stats: await getRoiStats(t.id, range.from, range.to) };
    }),
  );
  const mrrByCurrency = new Map<string, number>();
  for (const { t } of rows) if (t.active && !t.isDemo) mrrByCurrency.set(t.currency, (mrrByCurrency.get(t.currency) ?? 0) + t.monthlyFee);
  const totals = rows.reduce(
    (acc, { stats }) => ({ saved: acc.saved + stats.missedCallsSaved, dms: acc.dms + stats.dmsAnswered, handoffs: acc.handoffs + stats.leadsHandedOff }),
    { saved: 0, dms: 0, handoffs: 0 },
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Clients</h1>
          <p className="text-sm text-slate-500">Every client&apos;s automation, live, in their own timezone.</p>
        </div>
        <Link href="/admin/clients/new" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
          + Add client
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Active paying clients" value={rows.filter(({ t }) => t.active && !t.isDemo).length} sub={`${rows.filter(({ t }) => t.isDemo).length} demo profiles`} />
        <Stat
          label="MRR"
          tone="green"
          value={mrrByCurrency.size ? [...mrrByCurrency].map(([c, v]) => formatMoney(v, c)).join(" + ") : "—"}
          sub="Sum of monthly fees (non-demo)"
        />
        <Stat label="Missed calls saved (this month)" tone="blue" value={totals.saved} sub={`${totals.dms} DMs answered`} />
        <Stat label="Hot leads sent to owners" tone="amber" value={totals.handoffs} sub="This month, all clients" />
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {rows.map(({ t, stats }) => {
          const local = DateTime.now().setZone(t.timezone);
          const open = isWithinBusinessHours(t);
          return (
            <div key={t.id} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link href={`/admin/clients/${t.id}`} className="block truncate font-semibold hover:text-blue-600">
                    {t.name}
                  </Link>
                  <div className="truncate text-xs text-slate-500">{t.niche}</div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {t.isDemo ? <Badge tone="violet">demo</Badge> : t.active ? <Badge tone="green">live</Badge> : <Badge>paused</Badge>}
                  <span className="text-xs text-slate-500">
                    {t.country} · {local.toFormat("h:mm a")} {open ? "🟢" : "⚪"}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-slate-50 p-2">
                  <div className="text-lg font-bold">{stats.missedCallsSaved}</div>
                  <div className="text-[11px] text-slate-500">calls saved</div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2">
                  <div className="text-lg font-bold">{stats.dmsAnswered}</div>
                  <div className="text-[11px] text-slate-500">DMs answered</div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2">
                  <div className="text-lg font-bold">{stats.leadsHandedOff}</div>
                  <div className="text-[11px] text-slate-500">hot leads</div>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between text-sm">
                <span className="text-slate-500">Est. revenue saved</span>
                <span className="font-semibold text-emerald-600">{formatMoney(stats.estimatedRevenue, t.currency)}</span>
              </div>
              {t._count.conversations > 0 && (
                <div className="mt-2 text-xs text-amber-700">⏸ {t._count.conversations} conversation(s) waiting on the owner</div>
              )}
              <div className="mt-4 flex gap-2">
                <Link href={`/admin/clients/${t.id}/conversations`} className="flex-1 rounded-lg border border-slate-300 py-1.5 text-center text-sm hover:bg-slate-50">
                  Conversations
                </Link>
                <Link href={`/admin/clients/${t.id}/edit`} className="flex-1 rounded-lg border border-slate-300 py-1.5 text-center text-sm hover:bg-slate-50">
                  Edit
                </Link>
              </div>
            </div>
          );
        })}
        {rows.length === 0 && (
          <div className="rounded-2xl border border-dashed border-slate-300 p-10 text-center text-slate-500 md:col-span-2 xl:col-span-3">
            No clients yet. <Link href="/admin/clients/new" className="text-blue-600 underline">Add your first client</Link> or run <code>npm run db:seed</code> for demo data.
          </div>
        )}
      </div>
    </div>
  );
}
