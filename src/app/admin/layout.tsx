import Link from "next/link";
import { LogoutButton } from "./logout-button";
import { OperatorClock } from "./operator-clock";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-3">
          <div className="flex items-center gap-6">
            <Link href="/admin" className="flex items-center gap-2 font-semibold">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">⚡</span>
              FrontDesk AI
            </Link>
            <nav className="flex items-center gap-1 text-sm">
              <Link href="/admin" className="rounded-lg px-3 py-1.5 text-slate-600 hover:bg-slate-100">
                Clients
              </Link>
              <Link href="/admin/clients/new" className="rounded-lg px-3 py-1.5 text-slate-600 hover:bg-slate-100">
                + New client
              </Link>
              <Link href="/admin/setup" className="rounded-lg px-3 py-1.5 text-slate-600 hover:bg-slate-100">
                Setup check
              </Link>
              <Link href="/demo" target="_blank" className="rounded-lg px-3 py-1.5 text-slate-600 hover:bg-slate-100">
                Demo ↗
              </Link>
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <OperatorClock timezone={process.env.OPERATOR_TIMEZONE?.trim() || "Asia/Manila"} />
            <LogoutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-6">{children}</main>
    </div>
  );
}
