"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Select, Textarea } from "@/components/ui";

export function ValueReport({ tenantId }: { tenantId: string }) {
  const [month, setMonth] = useState("-1");
  const [report, setReport] = useState("");
  const [label, setLabel] = useState("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/tenants/${tenantId}/value-report?month=${month}`);
      const data = (await res.json()) as { report?: string; label?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed to build report");
      setReport(data.report ?? "");
      setLabel(data.label ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to build report");
    } finally {
      setLoading(false);
    }
  }, [tenantId, month]);

  useEffect(() => {
    void load();
  }, [load]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Clipboard blocked — select the text and copy manually.");
    }
  }

  return (
    <Card
      title="Monthly value report"
      actions={
        <div className="flex items-center gap-2">
          <Select value={month} onChange={(e) => setMonth(e.target.value)} className="w-36 py-1.5">
            <option value="0">This month</option>
            <option value="-1">Last month</option>
            <option value="-2">2 months ago</option>
          </Select>
          <Button variant="secondary" onClick={() => void load()} disabled={loading}>
            ↻
          </Button>
        </div>
      }
    >
      <p className="mb-2 text-xs text-slate-500">Paste this into SMS, WhatsApp or email to your client every month{label ? ` (${label})` : ""}. Edit freely before sending.</p>
      <Textarea rows={14} value={report} onChange={(e) => setReport(e.target.value)} className="font-mono text-[13px]" />
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      <div className="mt-3 flex gap-2">
        <Button onClick={() => void copy()} disabled={!report}>
          {copied ? "✓ Copied" : "Copy report"}
        </Button>
        <a href={`mailto:?subject=${encodeURIComponent(`Your ${label} automation report`)}&body=${encodeURIComponent(report)}`} className="inline-flex items-center rounded-lg border border-slate-300 px-3.5 py-2 text-sm hover:bg-slate-50">
          Open in email
        </a>
      </div>
    </Card>
  );
}
