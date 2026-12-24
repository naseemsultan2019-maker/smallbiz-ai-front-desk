import Link from "next/link";
import { prisma } from "@/lib/db";
import { CheckList } from "@/components/check-list";
import { Card } from "@/components/ui";
import { systemChecks } from "@/lib/services/diagnostics";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  const [checks, clients] = await Promise.all([
    systemChecks(),
    prisma.tenant.findMany({ where: { isDemo: false }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Setup check</h1>
        <p className="text-sm text-slate-500">Each visit tests this installation for real, including one question to the AI.</p>
      </div>
      <Card title="This installation">
        <CheckList checks={checks} />
      </Card>
      <Card title="Clients">
        {clients.length === 0 ? (
          <p className="text-sm text-slate-500">
            No real clients yet.{" "}
            <Link href="/admin/clients/new" className="text-blue-600 underline">
              Add one
            </Link>{" "}
            to check its phone and alerts.
          </p>
        ) : (
          <ul className="space-y-1 text-sm">
            {clients.map((c) => (
              <li key={c.id}>
                <Link href={`/admin/clients/${c.id}`} className="text-blue-600 underline">
                  {c.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
