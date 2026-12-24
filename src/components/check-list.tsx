import type { Check, CheckStatus } from "@/lib/services/diagnostics";
import { Badge } from "./ui";

const LOOK: Record<CheckStatus, { tone: "green" | "amber" | "red" | "slate"; text: string }> = {
  ok: { tone: "green", text: "Working" },
  warn: { tone: "amber", text: "Check" },
  fail: { tone: "red", text: "Fix" },
  todo: { tone: "slate", text: "Not set up" },
};

export function CheckList({ checks }: { checks: Check[] }) {
  return (
    <ul className="divide-y divide-slate-100">
      {checks.map((c) => (
        <li key={c.id} className="grid gap-1 py-2.5 sm:grid-cols-[200px_90px_1fr] sm:items-baseline sm:gap-3">
          <span className="text-sm font-medium">{c.label}</span>
          <span>
            <Badge tone={LOOK[c.status].tone}>{LOOK[c.status].text}</Badge>
          </span>
          <span className="break-words text-sm text-slate-600">{c.detail}</span>
        </li>
      ))}
    </ul>
  );
}
