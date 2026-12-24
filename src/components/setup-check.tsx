"use client";

import { useCallback, useEffect, useState } from "react";
import type { Check } from "@/lib/services/diagnostics";
import { CheckList } from "./check-list";
import { Button, Card, Input } from "./ui";

export function SetupCheck({ tenantId, defaultPhone }: { tenantId: string; defaultPhone: string }) {
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState<"alert" | "text" | null>(null);
  const [phone, setPhone] = useState(defaultPhone);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/tenants/${tenantId}/checks`, { cache: "no-store" });
      const data = (await res.json()) as { checks?: Check[]; error?: string };
      if (!res.ok || !data.checks) throw new Error(data.error ?? `Check failed (${res.status})`);
      setChecks(data.checks);
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : "Check failed" });
    } finally {
      setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async (payload: { kind: "alert" } | { kind: "text"; to: string }) => {
    setSending(payload.kind);
    setResult(null);
    try {
      const res = await fetch(`/api/admin/tenants/${tenantId}/test-send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = (await res.json()) as { message?: string; error?: string };
      setResult({ ok: res.ok, text: data.message ?? data.error ?? `Failed (${res.status})` });
    } catch {
      setResult({ ok: false, text: "Could not reach the server" });
    } finally {
      setSending(null);
    }
  };

  return (
    <Card
      title="Setup check"
      actions={
        <Button type="button" variant="secondary" disabled={loading} onClick={() => void load()}>
          {loading ? "Checking…" : "Check again"}
        </Button>
      }
    >
      {checks ? <CheckList checks={checks} /> : <p className="text-sm text-slate-500">{loading ? "Checking the connections…" : "No result."}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
        <Button type="button" disabled={sending !== null} onClick={() => void send({ kind: "alert" })}>
          {sending === "alert" ? "Sending…" : "Send the owner a test alert"}
        </Button>
        <Input aria-label="Phone number for a test text" className="max-w-48" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0917 123 4567" />
        <Button type="button" variant="secondary" disabled={sending !== null || !phone.trim()} onClick={() => void send({ kind: "text", to: phone })}>
          {sending === "text" ? "Sending…" : "Send a test text"}
        </Button>
      </div>
      {result && (
        <p role="status" className={`mt-2 text-sm ${result.ok ? "text-emerald-700" : "text-red-600"}`}>
          {result.text}
        </p>
      )}
    </Card>
  );
}
