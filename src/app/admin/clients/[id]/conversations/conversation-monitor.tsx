"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, Textarea, cx } from "@/components/ui";

interface ListItem {
  id: string;
  channel: string;
  status: string;
  aiEnabled: boolean;
  pausedReason: string | null;
  leadTemperature: string;
  lastIntent: string | null;
  source: string;
  isSandbox: boolean;
  updatedAt: string;
  followUpDueAt: string | null;
  contact: { id: string; name: string | null; phone: string | null; psid: string | null; igsid: string | null; email: string | null };
  lastMessage: { body: string; createdAt: string; sender: string } | null;
}
interface Detail {
  id: string;
  channel: string;
  aiEnabled: boolean;
  status: string;
  pausedReason: string | null;
  leadTemperature: string;
  lastIntent: string | null;
  followUpDueAt: string | null;
  followUpSentAt: string | null;
  optedOut: boolean;
  metaWindowOpen: boolean | null;
  contact: { id: string; name: string | null; phone: string | null; email: string | null; details: Record<string, string | null> };
  messages: Array<{ id: string; direction: string; sender: string; body: string; status: string; error: string | null; createdAt: string; meta: Record<string, unknown> }>;
  handoffAlerts: Array<{ id: string; kind: string; reason: string; summary: string[]; deliveredVia: string; errors: string; createdAt: string }>;
}

const CHANNEL_ICON: Record<string, string> = { sms: "💬", messenger: "Ⓜ️", instagram: "📸" };

function fmt(iso: string, tz: string, withDate = false): string {
  try {
    return new Date(iso).toLocaleString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", ...(withDate ? { month: "short", day: "numeric" } : {}) });
  } catch {
    return new Date(iso).toLocaleString();
  }
}

function who(c: ListItem["contact"] | Detail["contact"]): string {
  return c.name ?? c.phone ?? ("psid" in c && c.psid ? "Messenger user" : "igsid" in c && c.igsid ? "Instagram user" : "Customer");
}

export function ConversationMonitor({
  tenant,
  initialConversationId,
  operatorTimezone,
}: {
  tenant: { id: string; name: string; timezone: string; isDemo: boolean };
  initialConversationId: string | null;
  operatorTimezone: string;
}) {
  const [items, setItems] = useState<ListItem[]>([]);
  const [filter, setFilter] = useState<"all" | "paused" | "hot">("all");
  const [showSandbox, setShowSandbox] = useState(false);
  const [selected, setSelected] = useState<string | null>(initialConversationId);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadList = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/tenants/${tenant.id}/conversations?filter=${filter}${showSandbox ? "&sandbox=1" : ""}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`List failed (${res.status})`);
      const data = (await res.json()) as { conversations: ListItem[] };
      setItems(data.conversations);
      setSelected((cur) => cur ?? data.conversations[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load conversations");
    }
  }, [tenant.id, filter, showSandbox]);

  const loadDetail = useCallback(async () => {
    if (!selected) return;
    try {
      const res = await fetch(`/api/admin/conversations/${selected}`, { cache: "no-store" });
      if (res.status === 404) {
        setDetail(null);
        return;
      }
      if (!res.ok) throw new Error(`Conversation failed (${res.status})`);
      const data = (await res.json()) as { conversation: Detail };
      setDetail(data.conversation);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load conversation");
    }
  }, [selected]);

  useEffect(() => {
    void loadList();
    const id = setInterval(() => void loadList(), 4000);
    return () => clearInterval(id);
  }, [loadList]);

  useEffect(() => {
    void loadDetail();
    const id = setInterval(() => void loadDetail(), 3000);
    return () => clearInterval(id);
  }, [loadDetail]);

  const msgCount = detail?.messages.length ?? 0;
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgCount, selected]);

  async function toggleAi(enabled: boolean) {
    if (!detail) return;
    setError(null);
    const res = await fetch(`/api/admin/conversations/${detail.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ aiEnabled: enabled }) });
    if (!res.ok) setError("Could not update AI status");
    await Promise.all([loadDetail(), loadList()]);
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !reply.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/conversations/${detail.id}/messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: reply }) });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Send failed");
      setReply("");
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Send failed");
    } finally {
      setSending(false);
    }
  }

  async function eraseContact() {
    if (!detail || !window.confirm("Permanently erase this contact and all their messages (GDPR erasure)? Their opt-out status is kept.")) return;
    const res = await fetch(`/api/admin/contacts/${detail.contact.id}`, { method: "DELETE" });
    if (!res.ok) {
      setError("Erase failed");
      return;
    }
    setSelected(null);
    setDetail(null);
    await loadList();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={`/admin/clients/${tenant.id}`} className="text-sm text-blue-600 hover:underline">
            ← {tenant.name}
          </Link>
          <h1 className="text-2xl font-bold">Live conversations</h1>
          <p className="text-xs text-slate-500">
            Times shown in the client&apos;s timezone ({tenant.timezone}); hover for your time ({operatorTimezone}). Auto-refreshing.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(["all", "paused", "hot"] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={cx("rounded-full px-3 py-1 text-sm", filter === f ? "bg-slate-900 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200")}>
              {f === "all" ? "All" : f === "paused" ? "⏸ Needs owner" : "🔥 Hot"}
            </button>
          ))}
          <label className="ml-2 flex items-center gap-1 text-xs text-slate-500">
            <input type="checkbox" checked={showSandbox} onChange={(e) => setShowSandbox(e.target.checked)} /> show demo chats
          </label>
        </div>
      </div>
      {error && <div className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</div>}

      <div className="grid h-[calc(100vh-220px)] min-h-[520px] grid-cols-1 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:grid-cols-[320px_1fr_300px]">
        <ul className="overflow-y-auto border-r border-slate-200">
          {items.length === 0 && <li className="p-6 text-center text-sm text-slate-500">No conversations yet.</li>}
          {items.map((c) => (
            <li key={c.id}>
              <button onClick={() => setSelected(c.id)} className={cx("w-full border-b border-slate-100 px-4 py-3 text-left hover:bg-slate-50", selected === c.id && "bg-blue-50")}>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">
                    {CHANNEL_ICON[c.channel] ?? "💬"} {who(c.contact)}
                  </span>
                  <span className="shrink-0 text-[11px] text-slate-500" title={`Your time: ${fmt(c.updatedAt, operatorTimezone, true)}`}>
                    {fmt(c.updatedAt, tenant.timezone, true)}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-xs text-slate-500">{c.lastMessage ? `${c.lastMessage.sender === "customer" ? "" : `${c.lastMessage.sender}: `}${c.lastMessage.body}` : "—"}</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {c.aiEnabled ? <Badge tone="green">AI on</Badge> : <Badge tone="amber">AI paused</Badge>}
                  {c.leadTemperature === "hot" && <Badge tone="red">hot</Badge>}
                  {c.leadTemperature === "warm" && <Badge tone="amber">warm</Badge>}
                  {c.source === "missed_call" && <Badge tone="blue">missed call</Badge>}
                  {c.isSandbox && <Badge tone="violet">demo</Badge>}
                </div>
              </button>
            </li>
          ))}
        </ul>

        <div className="flex min-h-0 flex-col">
          {detail ? (
            <>
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
                <div className="min-w-0">
                  <div className="truncate font-semibold">
                    {CHANNEL_ICON[detail.channel]} {who(detail.contact)}
                  </div>
                  <div className="text-xs text-slate-500">
                    {detail.contact.phone ?? detail.channel}
                    {detail.optedOut && <span className="ml-2 font-medium text-red-600">opted out (STOP)</span>}
                    {detail.metaWindowOpen === false && <span className="ml-2 font-medium text-amber-600">24h window closed</span>}
                    {detail.pausedReason && !detail.aiEnabled && <span className="ml-2 text-amber-700">⏸ {detail.pausedReason}</span>}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-slate-600">AI</span>
                  <button
                    onClick={() => void toggleAi(!detail.aiEnabled)}
                    className={cx("relative inline-flex h-6 w-11 rounded-full transition", detail.aiEnabled ? "bg-emerald-500" : "bg-slate-300")}
                    aria-label="Toggle AI"
                  >
                    <span className={cx("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition", detail.aiEnabled ? "left-[22px]" : "left-0.5")} />
                  </button>
                </div>
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto bg-slate-50 p-4">
                {detail.messages.map((m) =>
                  m.status === "note" ? (
                    <div key={m.id} className="text-center text-[11px] text-slate-500">
                      {m.body}
                    </div>
                  ) : (
                    <div key={m.id} className={cx("flex", m.direction === "inbound" ? "justify-start" : "justify-end")}>
                      <div className="max-w-[75%]">
                        <div
                          className={cx(
                            "whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm",
                            m.direction === "inbound" ? "bg-white shadow-sm" : m.sender === "owner" ? "bg-amber-200" : "bg-blue-600 text-white",
                            m.status === "blocked" || m.status === "failed" ? "opacity-60 ring-2 ring-red-300" : "",
                          )}
                        >
                          {m.body}
                        </div>
                        <div className={cx("mt-0.5 text-[10px] text-slate-500", m.direction !== "inbound" && "text-right")} title={`Your time: ${fmt(m.createdAt, operatorTimezone, true)}`}>
                          {m.direction === "inbound" ? "customer" : m.sender} · {fmt(m.createdAt, tenant.timezone)} · {m.status}
                          {m.error ? ` · ${m.error}` : ""}
                          {Array.isArray(m.meta.guardrails) && (m.meta.guardrails as string[]).length > 0 ? " · 🛡 guardrail" : ""}
                        </div>
                      </div>
                    </div>
                  ),
                )}
                <div ref={bottomRef} />
              </div>
              <form onSubmit={sendReply} className="flex gap-2 border-t border-slate-200 p-3">
                <Textarea rows={2} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply as the business (pauses the AI on this thread)…" className="flex-1" />
                <Button disabled={sending || !reply.trim()}>{sending ? "…" : "Send"}</Button>
              </form>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center text-sm text-slate-500">Select a conversation</div>
          )}
        </div>

        <aside className="hidden overflow-y-auto border-l border-slate-200 p-4 md:block">
          {detail && (
            <div className="space-y-5 text-sm">
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase text-slate-500">Lead</h3>
                <div className="flex flex-wrap gap-1">
                  <Badge tone={detail.leadTemperature === "hot" ? "red" : detail.leadTemperature === "warm" ? "amber" : "slate"}>{detail.leadTemperature}</Badge>
                  {detail.lastIntent && <Badge tone="blue">{detail.lastIntent}</Badge>}
                  {detail.followUpDueAt && <Badge tone="violet">follow-up {fmt(detail.followUpDueAt, tenant.timezone, true)}</Badge>}
                  {detail.followUpSentAt && <Badge>follow-up sent</Badge>}
                </div>
                <dl className="mt-2 space-y-1">
                  {Object.entries({ name: detail.contact.name, email: detail.contact.email, ...detail.contact.details })
                    .filter(([, val]) => val)
                    .map(([k, val]) => (
                      <div key={k} className="flex gap-2">
                        <dt className="w-24 shrink-0 text-slate-500">{k.replace(/_/g, " ")}</dt>
                        <dd className="font-medium">{val}</dd>
                      </div>
                    ))}
                </dl>
              </div>
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase text-slate-500">Owner alerts</h3>
                {detail.handoffAlerts.length === 0 && <p className="text-slate-400">None</p>}
                {detail.handoffAlerts.map((a) => (
                  <div key={a.id} className="mb-2 rounded-lg bg-slate-50 p-2">
                    <div className="font-medium">
                      {a.kind === "question" ? "❓" : a.kind === "loop" ? "⚠️" : "🔥"} {a.reason}
                    </div>
                    <ul className="text-xs text-slate-600">
                      {a.summary.map((b, i) => (
                        <li key={i}>• {b}</li>
                      ))}
                    </ul>
                    <div className="mt-1 text-[11px] text-slate-500">
                      via {a.deliveredVia || "—"} {a.errors && <span className="text-red-600">· {a.errors}</span>}
                    </div>
                  </div>
                ))}
              </div>
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase text-slate-500">Privacy (GDPR)</h3>
                <div className="flex flex-col gap-2">
                  <a href={`/api/admin/contacts/${detail.contact.id}`} className="rounded-lg border border-slate-300 px-3 py-1.5 text-center hover:bg-slate-50">
                    ⬇ Export contact data
                  </a>
                  <button onClick={() => void eraseContact()} className="rounded-lg border border-red-200 px-3 py-1.5 text-red-600 hover:bg-red-50">
                    Erase contact
                  </button>
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
