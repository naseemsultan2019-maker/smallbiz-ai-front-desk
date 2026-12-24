"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button, Card, Field, Input, Select, Textarea, Toggle } from "./ui";

const DAYS = [
  ["mon", "Monday"],
  ["tue", "Tuesday"],
  ["wed", "Wednesday"],
  ["thu", "Thursday"],
  ["fri", "Friday"],
  ["sat", "Saturday"],
  ["sun", "Sunday"],
] as const;

const COUNTRY_DEFAULTS: Record<string, { currency: string; timezone: string; quiet: [string, string]; label: string; sms?: "twilio" | "android" }> = {
  US: { currency: "USD", timezone: "America/New_York", quiet: ["21:00", "08:00"], label: "🇺🇸 United States" },
  CA: { currency: "CAD", timezone: "America/Toronto", quiet: ["21:00", "08:00"], label: "🇨🇦 Canada" },
  GB: { currency: "GBP", timezone: "Europe/London", quiet: ["20:00", "08:00"], label: "🇬🇧 United Kingdom" },
  IE: { currency: "EUR", timezone: "Europe/Dublin", quiet: ["20:00", "08:00"], label: "🇮🇪 Ireland" },
  AU: { currency: "AUD", timezone: "Australia/Sydney", quiet: ["20:00", "09:00"], label: "🇦🇺 Australia" },
  NZ: { currency: "NZD", timezone: "Pacific/Auckland", quiet: ["20:00", "09:00"], label: "🇳🇿 New Zealand" },
  DE: { currency: "EUR", timezone: "Europe/Berlin", quiet: ["20:00", "08:00"], label: "🇩🇪 Germany" },
  FR: { currency: "EUR", timezone: "Europe/Paris", quiet: ["20:00", "08:00"], label: "🇫🇷 France" },
  ES: { currency: "EUR", timezone: "Europe/Madrid", quiet: ["21:00", "09:00"], label: "🇪🇸 Spain" },
  IT: { currency: "EUR", timezone: "Europe/Rome", quiet: ["21:00", "09:00"], label: "🇮🇹 Italy" },
  NL: { currency: "EUR", timezone: "Europe/Amsterdam", quiet: ["20:00", "08:00"], label: "🇳🇱 Netherlands" },
  PH: { currency: "PHP", timezone: "Asia/Manila", quiet: ["21:00", "08:00"], label: "🇵🇭 Philippines", sms: "android" },
};

const COMMON_TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "America/Toronto",
  "America/Vancouver",
  "Europe/London",
  "Europe/Dublin",
  "Europe/Berlin",
  "Europe/Paris",
  "Europe/Madrid",
  "Europe/Rome",
  "Europe/Amsterdam",
  "Australia/Sydney",
  "Australia/Melbourne",
  "Australia/Brisbane",
  "Australia/Adelaide",
  "Australia/Perth",
  "Pacific/Auckland",
  "Asia/Manila",
];

export interface ClientFormValues {
  name: string;
  niche: string;
  country: string;
  currency: string;
  timezone: string;
  businessHours: Record<string, Array<[string, string]>>;
  quietHoursStart: string;
  quietHoursEnd: string;
  twilioNumber: string;
  twilioAccountSid: string;
  twilioAuthToken: string;
  forwardingNumber: string;
  ringTimeoutSeconds: number;
  smsProvider: "twilio" | "android";
  androidPhoneNumber: string;
  httpsmsApiKey: string;
  httpsmsWebhookKey: string;
  semaphoreSenderName: string;
  ignoredNumbers: string;
  privacyNoticeUrl: string;
  firstMessageFooter: string;
  metaPageId: string;
  metaPageAccessToken: string;
  instagramAccountId: string;
  ownerName: string;
  ownerPhone: string;
  ownerEmail: string;
  ownerWhatsapp: string;
  alertChannels: string[];
  alphaSenderId: string;
  bookingLink: string;
  orderLink: string;
  website: string;
  address: string;
  brandTone: string;
  customPrompt: string;
  missedCallTemplate: string;
  afterHoursTemplate: string;
  avgOrderValue: number;
  closeRate: number;
  monthlyFee: number;
  cooldownMinutes: number;
  followUpHours: number;
  autoResumeHours: number;
  dataRetentionDays: number;
  missedCallEnabled: boolean;
  smsAiEnabled: boolean;
  messengerEnabled: boolean;
  instagramEnabled: boolean;
  commentToDmEnabled: boolean;
  followUpEnabled: boolean;
  commentKeywords: string;
  commentReplyVariations: string[];
  isDemo: boolean;
  active: boolean;
  catalogItems: Array<{ name: string; price: string; description: string; category: string; available: boolean }>;
  faqs: Array<{ question: string; answer: string }>;
}

export const EMPTY_CLIENT: ClientFormValues = {
  name: "",
  niche: "",
  country: "US",
  currency: "USD",
  timezone: "America/New_York",
  businessHours: { mon: [["09:00", "17:00"]], tue: [["09:00", "17:00"]], wed: [["09:00", "17:00"]], thu: [["09:00", "17:00"]], fri: [["09:00", "17:00"]], sat: [], sun: [] },
  quietHoursStart: "21:00",
  quietHoursEnd: "08:00",
  twilioNumber: "",
  twilioAccountSid: "",
  twilioAuthToken: "",
  forwardingNumber: "",
  ringTimeoutSeconds: 20,
  smsProvider: "twilio",
  androidPhoneNumber: "",
  httpsmsApiKey: "",
  httpsmsWebhookKey: "",
  semaphoreSenderName: "",
  ignoredNumbers: "",
  privacyNoticeUrl: "",
  firstMessageFooter: "",
  metaPageId: "",
  metaPageAccessToken: "",
  instagramAccountId: "",
  ownerName: "",
  ownerPhone: "",
  ownerEmail: "",
  ownerWhatsapp: "",
  alertChannels: ["sms"],
  alphaSenderId: "",
  bookingLink: "",
  orderLink: "",
  website: "",
  address: "",
  brandTone: "friendly, warm and concise",
  customPrompt: "",
  missedCallTemplate: "Hi! This is {business}. Sorry we missed your call! How can we help? You can also book here: {link}",
  afterHoursTemplate: "Hi! This is {business}. We're closed right now but we got your call. Text us what you need and we'll help right away. {link}",
  avgOrderValue: 100,
  closeRate: 0.3,
  monthlyFee: 250,
  cooldownMinutes: 60,
  followUpHours: 4,
  autoResumeHours: 24,
  dataRetentionDays: 365,
  missedCallEnabled: true,
  smsAiEnabled: true,
  messengerEnabled: true,
  instagramEnabled: true,
  commentToDmEnabled: true,
  followUpEnabled: true,
  commentKeywords: "price,how much,hm,hmu,link,cost,available,interested,info,dm",
  commentReplyVariations: [],
  isDemo: false,
  active: true,
  catalogItems: [],
  faqs: [],
};

type Issues = Record<string, string>;

export function ClientForm({ initial, tenantId }: { initial: ClientFormValues; tenantId?: string }) {
  const router = useRouter();
  const [v, setV] = useState<ClientFormValues>(initial);
  const [issues, setIssues] = useState<Issues>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [raw, setRaw] = useState("");
  const [structuring, setStructuring] = useState(false);
  const [structureNote, setStructureNote] = useState<string | null>(null);
  const [mode, setMode] = useState<"append" | "replace">("append");

  const set = <K extends keyof ClientFormValues>(key: K, value: ClientFormValues[K]) => setV((s) => ({ ...s, [key]: value }));
  const variationsText = useMemo(() => v.commentReplyVariations.join("\n"), [v.commentReplyVariations]);

  function changeCountry(code: string) {
    const d = COUNTRY_DEFAULTS[code];
    if (!d) return;
    setV((s) => ({ ...s, country: code, currency: d.currency, timezone: d.timezone, quietHoursStart: d.quiet[0], quietHoursEnd: d.quiet[1], smsProvider: d.sms ?? "twilio" }));
  }

  function setDay(day: string, ranges: Array<[string, string]>) {
    setV((s) => ({ ...s, businessHours: { ...s.businessHours, [day]: ranges } }));
  }

  async function structure() {
    setStructuring(true);
    setStructureNote(null);
    try {
      const res = await fetch("/api/admin/structure-catalog", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ raw }) });
      const data = (await res.json()) as { data?: { catalog: ClientFormValues["catalogItems"]; faqs: ClientFormValues["faqs"] }; provider?: string; error?: string };
      if (!res.ok || !data.data) throw new Error(data.error ?? "Could not structure the text");
      const catalog = data.data.catalog.map((c) => ({ ...c, available: true }));
      setV((s) => ({
        ...s,
        catalogItems: mode === "replace" ? catalog : [...s.catalogItems, ...catalog],
        faqs: mode === "replace" ? data.data!.faqs : [...s.faqs, ...data.data!.faqs],
      }));
      setStructureNote(`Added ${catalog.length} items and ${data.data.faqs.length} FAQs (${data.provider === "fallback" ? "offline parser" : `AI: ${data.provider}`}). Review below before saving.`);
    } catch (err) {
      setStructureNote(err instanceof Error ? err.message : "Could not structure the text");
    } finally {
      setStructuring(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setIssues({});
    try {
      const payload = {
        ...v,
        catalogItems: v.catalogItems.filter((c) => c.name.trim() && c.price.trim()),
        faqs: v.faqs.filter((f) => f.question.trim() && f.answer.trim()),
      };
      const res = await fetch(tenantId ? `/api/admin/tenants/${tenantId}` : "/api/admin/tenants", {
        method: tenantId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { tenant?: { id: string }; error?: string; details?: Array<{ path: string; message: string }> };
      if (!res.ok) {
        if (data.details) setIssues(Object.fromEntries(data.details.map((d) => [d.path, d.message])));
        throw new Error(data.error ?? "Save failed");
      }
      router.push(`/admin/clients/${data.tenant?.id ?? tenantId}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!tenantId || !window.confirm(`Delete ${v.name} and ALL its conversations? This cannot be undone.`)) return;
    const res = await fetch(`/api/admin/tenants/${tenantId}`, { method: "DELETE" });
    if (res.ok) {
      router.push("/admin");
      router.refresh();
    } else setError("Delete failed");
  }

  const issueList = Object.entries(issues);

  return (
    <form onSubmit={save} className="space-y-6">
      {(error || issueList.length > 0) && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <div className="font-medium">{error}</div>
          {issueList.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {issueList.map(([k, m]) => (
                <li key={k}>
                  <b>{k}</b>: {m}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <Card title="1 · Business">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Business name" error={issues.name}>
            <Input required value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="Bella's Nail Studio" />
          </Field>
          <Field label="Niche" hint="Used in the AI prompt, e.g. 'nail salon', 'plumbing service'">
            <Input value={v.niche} onChange={(e) => set("niche", e.target.value)} placeholder="nail salon" />
          </Field>
          <Field label="Country" hint="Sets phone format, compliance wording, currency and quiet-hour defaults">
            <Select value={v.country} onChange={(e) => changeCountry(e.target.value)}>
              {Object.entries(COUNTRY_DEFAULTS).map(([code, d]) => (
                <option key={code} value={code}>
                  {d.label}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Currency">
              <Select value={v.currency} onChange={(e) => set("currency", e.target.value)}>
                {["USD", "CAD", "GBP", "EUR", "AUD", "NZD"].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </Field>
            <Field label="Timezone" error={issues.timezone}>
              <Input list="tz-list" value={v.timezone} onChange={(e) => set("timezone", e.target.value)} />
              <datalist id="tz-list">
                {COMMON_TIMEZONES.map((tz) => (
                  <option key={tz} value={tz} />
                ))}
              </datalist>
            </Field>
          </div>
          <Field label="Address / service area">
            <Input value={v.address} onChange={(e) => set("address", e.target.value)} />
          </Field>
          <Field label="Website" error={issues.website}>
            <Input value={v.website} onChange={(e) => set("website", e.target.value)} placeholder="https://" />
          </Field>
        </div>
      </Card>

      <Card title="2 · Hours (client's local time)">
        <div className="grid gap-2 md:grid-cols-2">
          {DAYS.map(([key, label]) => {
            const ranges = v.businessHours[key] ?? [];
            const open = ranges.length > 0;
            const first = ranges[0] ?? ["09:00", "17:00"];
            return (
              <div key={key} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2">
                <label className="flex w-28 items-center gap-2 text-sm">
                  <input type="checkbox" checked={open} onChange={(e) => setDay(key, e.target.checked ? [["09:00", "17:00"]] : [])} />
                  {label}
                </label>
                {open ? (
                  <div className="flex items-center gap-2 text-sm">
                    <Input type="time" value={first[0]} onChange={(e) => setDay(key, [[e.target.value, first[1]], ...ranges.slice(1)])} className="w-28 py-1" />
                    <span>–</span>
                    <Input type="time" value={first[1]} onChange={(e) => setDay(key, [[first[0], e.target.value], ...ranges.slice(1)])} className="w-28 py-1" />
                  </div>
                ) : (
                  <span className="text-sm text-slate-400">Closed</span>
                )}
              </div>
            );
          })}
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          <Field label="Quiet hours start" hint="No follow-ups/proactive texts from this time">
            <Input type="time" value={v.quietHoursStart} onChange={(e) => set("quietHoursStart", e.target.value)} />
          </Field>
          <Field label="Quiet hours end">
            <Input type="time" value={v.quietHoursEnd} onChange={(e) => set("quietHoursEnd", e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card title="3 · Price list & FAQ (the AI's brain)">
        <Field label="Paste anything: messy price list, menu, FB post, policies" hint="We'll turn it into clean items and FAQs you can review.">
          <Textarea rows={6} value={raw} onChange={(e) => setRaw(e.target.value)} placeholder={"Gel manicure 35\nPedi - $45 (60 min)\nAcrylic full set from $55\nWe're closed Mondays\nCancellation: 24h notice or $15 fee"} />
        </Field>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button type="button" onClick={() => void structure()} disabled={structuring || raw.trim().length < 3}>
            {structuring ? "Structuring…" : "✨ Auto-structure"}
          </Button>
          <label className="flex items-center gap-1 text-sm">
            <input type="radio" checked={mode === "append"} onChange={() => setMode("append")} /> Add to existing
          </label>
          <label className="flex items-center gap-1 text-sm">
            <input type="radio" checked={mode === "replace"} onChange={() => setMode("replace")} /> Replace
          </label>
          {structureNote && <span className="text-sm text-slate-600">{structureNote}</span>}
        </div>

        <h3 className="mb-2 mt-6 text-sm font-semibold">Catalog ({v.catalogItems.length})</h3>
        <div className="space-y-2">
          {v.catalogItems.map((c, i) => (
            <div key={i} className="grid grid-cols-12 items-center gap-2">
              <Input className="col-span-4" value={c.name} placeholder="Item / service" onChange={(e) => set("catalogItems", v.catalogItems.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <Input className="col-span-2" value={c.price} placeholder="$45" onChange={(e) => set("catalogItems", v.catalogItems.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} />
              <Input className="col-span-3" value={c.description} placeholder="Details" onChange={(e) => set("catalogItems", v.catalogItems.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
              <Input className="col-span-1" value={c.category} placeholder="Cat." onChange={(e) => set("catalogItems", v.catalogItems.map((x, j) => (j === i ? { ...x, category: e.target.value } : x)))} />
              <label className="col-span-1 flex items-center gap-1 text-xs">
                <input type="checkbox" checked={c.available} onChange={(e) => set("catalogItems", v.catalogItems.map((x, j) => (j === i ? { ...x, available: e.target.checked } : x)))} />
                In stock
              </label>
              <button type="button" className="col-span-1 text-sm text-red-600" onClick={() => set("catalogItems", v.catalogItems.filter((_, j) => j !== i))}>
                Remove
              </button>
            </div>
          ))}
          <Button type="button" variant="secondary" onClick={() => set("catalogItems", [...v.catalogItems, { name: "", price: "", description: "", category: "", available: true }])}>
            + Add item
          </Button>
        </div>

        <h3 className="mb-2 mt-6 text-sm font-semibold">FAQs ({v.faqs.length})</h3>
        <div className="space-y-2">
          {v.faqs.map((f, i) => (
            <div key={i} className="grid grid-cols-12 gap-2">
              <Input className="col-span-4" value={f.question} placeholder="Question" onChange={(e) => set("faqs", v.faqs.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)))} />
              <Textarea className="col-span-7" rows={1} value={f.answer} placeholder="Answer" onChange={(e) => set("faqs", v.faqs.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))} />
              <button type="button" className="col-span-1 text-sm text-red-600" onClick={() => set("faqs", v.faqs.filter((_, j) => j !== i))}>
                Remove
              </button>
            </div>
          ))}
          <Button type="button" variant="secondary" onClick={() => set("faqs", [...v.faqs, { question: "", answer: "" }])}>
            + Add FAQ
          </Button>
        </div>
      </Card>

      <Card title="4 · AI voice & templates">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Brand tone">
            <Input value={v.brandTone} onChange={(e) => set("brandTone", e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Booking link" error={issues.bookingLink}>
              <Input value={v.bookingLink} onChange={(e) => set("bookingLink", e.target.value)} placeholder="https://" />
            </Field>
            <Field label="Order / shop link" error={issues.orderLink}>
              <Input value={v.orderLink} onChange={(e) => set("orderLink", e.target.value)} placeholder="https://" />
            </Field>
          </div>
          <Field label="Owner instructions for the AI" hint="Policies, upsells, things to never say" className="md:col-span-2">
            <Textarea rows={3} value={v.customPrompt} onChange={(e) => set("customPrompt", e.target.value)} />
          </Field>
          <Field label="Missed-call text" hint="{business} {link} {owner} {messenger} (m.me link) {privacy} are replaced automatically" error={issues.missedCallTemplate}>
            <Textarea rows={3} value={v.missedCallTemplate} onChange={(e) => set("missedCallTemplate", e.target.value)} />
          </Field>
          <Field label="After-hours missed-call text" error={issues.afterHoursTemplate}>
            <Textarea rows={3} value={v.afterHoursTemplate} onChange={(e) => set("afterHoursTemplate", e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card title="5 · Connections">
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Missed calls & texting via" hint="Philippines: the client's own Android phone. US/UK/AU/EU: Twilio." className="md:col-span-3">
            <Select value={v.smsProvider} onChange={(e) => set("smsProvider", e.target.value as ClientFormValues["smsProvider"])}>
              <option value="twilio">Twilio number + call forwarding</option>
              <option value="android">Client&apos;s own Android phone (httpSMS app)</option>
            </Select>
          </Field>
          {v.smsProvider === "android" ? (
            <>
              <Field label="Shop phone number (SIM in the Android)" error={issues.androidPhoneNumber} hint="The number customers already call, e.g. 0917 123 4567">
                <Input value={v.androidPhoneNumber} onChange={(e) => set("androidPhoneNumber", e.target.value)} placeholder="+639171234567" />
              </Field>
              <Field label="httpSMS API key" error={issues.httpsmsApiKey} hint="httpSMS dashboard → Settings → API key">
                <Input type="password" value={v.httpsmsApiKey} onChange={(e) => set("httpsmsApiKey", e.target.value)} autoComplete="off" />
              </Field>
              <Field label="httpSMS webhook signing key (optional)" hint="Blank = use HTTPSMS_WEBHOOK_SIGNING_KEY">
                <Input type="password" value={v.httpsmsWebhookKey} onChange={(e) => set("httpsmsWebhookKey", e.target.value)} autoComplete="off" />
              </Field>
            </>
          ) : null}
          <div className={v.smsProvider === "android" ? "hidden" : "contents"}>
          <Field label="Twilio number (E.164)" error={issues.twilioNumber} hint="The number customers call/text">
            <Input value={v.twilioNumber} onChange={(e) => set("twilioNumber", e.target.value)} placeholder="+15125550100" />
          </Field>
          <Field label="Forward calls to" error={issues.forwardingNumber} hint="Owner's phone rings first during hours">
            <Input value={v.forwardingNumber} onChange={(e) => set("forwardingNumber", e.target.value)} />
          </Field>
          <Field label="Ring timeout (seconds)">
            <Input type="number" min={5} max={60} value={v.ringTimeoutSeconds} onChange={(e) => set("ringTimeoutSeconds", Number(e.target.value))} />
          </Field>
          <Field label="Twilio subaccount SID (optional)" hint="Leave blank to use the global account">
            <Input value={v.twilioAccountSid} onChange={(e) => set("twilioAccountSid", e.target.value)} />
          </Field>
          <Field label="Twilio subaccount auth token (optional)">
            <Input type="password" value={v.twilioAuthToken} onChange={(e) => set("twilioAuthToken", e.target.value)} autoComplete="off" />
          </Field>
          <div />
          </div>
          <Field label="Facebook Page ID" error={issues.metaPageId}>
            <Input value={v.metaPageId} onChange={(e) => set("metaPageId", e.target.value)} />
          </Field>
          <Field label="Instagram account ID" error={issues.instagramAccountId}>
            <Input value={v.instagramAccountId} onChange={(e) => set("instagramAccountId", e.target.value)} />
          </Field>
          <Field label="Page access token" hint="Long-lived token with pages_messaging / instagram_manage_messages">
            <Input type="password" value={v.metaPageAccessToken} onChange={(e) => set("metaPageAccessToken", e.target.value)} autoComplete="off" />
          </Field>
        </div>
      </Card>

      <Card title="6 · Owner alerts">
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Owner name">
            <Input value={v.ownerName} onChange={(e) => set("ownerName", e.target.value)} />
          </Field>
          <Field label="Owner mobile" error={issues.ownerPhone}>
            <Input value={v.ownerPhone} onChange={(e) => set("ownerPhone", e.target.value)} />
          </Field>
          <Field label="Owner email" error={issues.ownerEmail}>
            <Input type="email" value={v.ownerEmail} onChange={(e) => set("ownerEmail", e.target.value)} />
          </Field>
          <Field label="Owner WhatsApp (if different)" error={issues.ownerWhatsapp}>
            <Input value={v.ownerWhatsapp} onChange={(e) => set("ownerWhatsapp", e.target.value)} />
          </Field>
          <Field label="Alpha sender ID (UK/EU/AU only)" hint="e.g. GlowClinic. One-way alerts only; not used in US/CA" error={issues.alphaSenderId}>
            <Input maxLength={11} value={v.alphaSenderId} onChange={(e) => set("alphaSenderId", e.target.value)} />
          </Field>
          <Field label="Semaphore sender name (PH)" hint="Approved sender name for alerts to +63 mobiles. Blank = your default" error={issues.semaphoreSenderName}>
            <Input maxLength={11} value={v.semaphoreSenderName} onChange={(e) => set("semaphoreSenderName", e.target.value)} />
          </Field>
          <Field label="Alert channels" error={issues.alertChannels}>
            <div className="flex gap-4 pt-2">
              {["sms", "whatsapp", "email"].map((ch) => (
                <label key={ch} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={v.alertChannels.includes(ch)}
                    onChange={(e) => set("alertChannels", e.target.checked ? [...v.alertChannels, ch] : v.alertChannels.filter((c) => c !== ch))}
                  />
                  {ch.toUpperCase()}
                </label>
              ))}
            </div>
          </Field>
        </div>
      </Card>

      <Card title="7 · Automations">
        <div className="grid gap-1 md:grid-cols-2">
          <Toggle checked={v.missedCallEnabled} onChange={(x) => set("missedCallEnabled", x)} label="Missed-call text-back" description="Text callers we couldn't answer within seconds" />
          <Toggle checked={v.smsAiEnabled} onChange={(x) => set("smsAiEnabled", x)} label="2-way AI SMS" description="AI answers replies and qualifies leads" />
          <Toggle checked={v.messengerEnabled} onChange={(x) => set("messengerEnabled", x)} label="Facebook Messenger auto-replies" />
          <Toggle checked={v.instagramEnabled} onChange={(x) => set("instagramEnabled", x)} label="Instagram DM auto-replies" />
          <Toggle checked={v.commentToDmEnabled} onChange={(x) => set("commentToDmEnabled", x)} label="Comment-to-DM" description="Reply publicly + private DM on keyword comments" />
          <Toggle checked={v.followUpEnabled} onChange={(x) => set("followUpEnabled", x)} label="One polite follow-up" description="For warm leads who go quiet (respects quiet hours)" />
          <Toggle checked={v.isDemo} onChange={(x) => set("isDemo", x)} label="Sandbox / demo mode" description="Never sends real messages; usable in /demo" />
          <Toggle checked={v.active} onChange={(x) => set("active", x)} label="Client active" description="Turn off to pause everything (e.g. unpaid)" />
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Field label="Comment trigger keywords" hint="Comma separated, whole-word match">
            <Input value={v.commentKeywords} onChange={(e) => set("commentKeywords", e.target.value)} />
          </Field>
          <Field label="Public comment reply variations" hint="One per line, {name} = commenter's first name">
            <Textarea rows={3} value={variationsText} onChange={(e) => set("commentReplyVariations", e.target.value.split("\n").map((l) => l.trim()).filter(Boolean))} />
          </Field>
          <div className="grid grid-cols-2 gap-3 md:col-span-2 lg:grid-cols-4">
            <Field label="Repeat-caller cooldown (min)">
              <Input type="number" min={0} value={v.cooldownMinutes} onChange={(e) => set("cooldownMinutes", Number(e.target.value))} />
            </Field>
            <Field label="Follow-up after (hours)">
              <Input type="number" min={1} max={168} value={v.followUpHours} onChange={(e) => set("followUpHours", Number(e.target.value))} />
            </Field>
            <Field label="AI back on after (hours)" hint="Quiet time after a handoff or your manual reply. 0 = never">
              <Input type="number" min={0} max={720} value={v.autoResumeHours} onChange={(e) => set("autoResumeHours", Number(e.target.value))} />
            </Field>
            <Field label="Data retention (days, 0 = forever)" hint="GDPR / PH Data Privacy Act: auto-purge old messages">
              <Input type="number" min={0} max={3650} value={v.dataRetentionDays} onChange={(e) => set("dataRetentionDays", Number(e.target.value))} />
            </Field>
          </div>
          <Field label="Never auto-reply to these numbers" hint="Owner, family, staff, suppliers. Comma or one per line" error={issues.ignoredNumbers}>
            <Textarea rows={2} value={v.ignoredNumbers} onChange={(e) => set("ignoredNumbers", e.target.value)} placeholder="0917 000 0000, 0918 111 1111" />
          </Field>
          <div className="grid gap-4">
            <Field label="Privacy notice link" hint="Used by {privacy} and the PH first-text footer" error={issues.privacyNoticeUrl}>
              <Input value={v.privacyNoticeUrl} onChange={(e) => set("privacyNoticeUrl", e.target.value)} placeholder="https://" />
            </Field>
            <Field label="First-text footer (optional)" hint="Added to the first text a caller ever gets. Blank = country default (PH: opt-out + privacy)" error={issues.firstMessageFooter}>
              <Input maxLength={160} value={v.firstMessageFooter} onChange={(e) => set("firstMessageFooter", e.target.value)} placeholder="Reply STOP to opt out." />
            </Field>
          </div>
        </div>
      </Card>

      <Card title="8 · ROI & billing">
        <div className="grid gap-4 md:grid-cols-3">
          <Field label={`Average sale (${v.currency})`}>
            <Input type="number" min={0} value={v.avgOrderValue} onChange={(e) => set("avgOrderValue", Number(e.target.value))} />
          </Field>
          <Field label="Close rate (%)" hint="% of engaged leads that buy">
            <Input type="number" min={0} max={100} value={Math.round(v.closeRate * 100)} onChange={(e) => set("closeRate", Number(e.target.value) / 100)} />
          </Field>
          <Field label={`Your monthly fee (${v.currency})`}>
            <Input type="number" min={0} value={v.monthlyFee} onChange={(e) => set("monthlyFee", Number(e.target.value))} />
          </Field>
        </div>
      </Card>

      <div className="sticky bottom-0 -mx-6 flex items-center justify-between gap-3 border-t border-slate-200 bg-white/95 px-6 py-3 backdrop-blur">
        {tenantId ? (
          <Button type="button" variant="ghost" className="text-red-600" onClick={() => void remove()}>
            Delete client
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" onClick={() => router.back()}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : tenantId ? "Save changes" : "Create client"}
          </Button>
        </div>
      </div>
    </form>
  );
}
