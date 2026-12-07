import { vi } from "vitest";
import { prisma } from "@/lib/db";
import { computeTwilioSignature } from "@/lib/messaging/twilio";
import { computeMetaSignature } from "@/lib/messaging/meta";
import { createTenant, tenantInput } from "@/lib/services/tenants";
import { loadTenant, type TenantWithData } from "@/lib/services/conversation";

export const TWILIO_TOKEN = "test-twilio-auth-token";
export const BASE = "https://test.example";

export interface CapturedRequest {
  url: string;
  method: string;
  body: string;
  form: Record<string, string>;
  json: Record<string, unknown> | null;
}

/** Replaces global fetch: captures every outbound provider call and returns a success response. */
export function stubFetch() {
  const calls: CapturedRequest[] = [];
  let n = 0;
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const raw = init?.body instanceof URLSearchParams ? init.body.toString() : typeof init?.body === "string" ? init.body : "";
    const form = init?.body instanceof URLSearchParams ? Object.fromEntries(init.body.entries()) : {};
    let json: Record<string, unknown> | null = null;
    try {
      json = raw && !(init?.body instanceof URLSearchParams) ? (JSON.parse(raw) as Record<string, unknown>) : null;
    } catch {
      json = null;
    }
    calls.push({ url, method: init?.method ?? "GET", body: raw, form, json });
    n++;
    if (url.includes("api.twilio.com")) return Response.json({ sid: uid("SMout") }, { status: 201 });
    if (url.includes("graph.facebook.com")) return Response.json({ message_id: uid("m_out_"), id: uid("c_out_") });
    if (url.includes("api.httpsms.com")) return Response.json({ data: { id: uid("hs-out-"), status: "pending" }, message: "message added to queue", status: "success" });
    if (url.includes("semaphore.co")) return Response.json([{ message_id: n, status: "Pending", recipient: "639000000000" }]);
    return Response.json({ id: `x${n}` });
  });
  vi.stubGlobal("fetch", fn);
  return {
    calls,
    twilio: () => calls.filter((c) => c.url.includes("api.twilio.com")),
    graph: () => calls.filter((c) => c.url.includes("graph.facebook.com")),
    httpsms: () => calls.filter((c) => c.url.includes("api.httpsms.com")),
    semaphore: () => calls.filter((c) => c.url.includes("semaphore.co")),
    resend: () => calls.filter((c) => c.url.includes("api.resend.com")),
    reset: () => calls.splice(0, calls.length),
  };
}

let counter = 0;
export function uid(prefix = "x"): string {
  counter++;
  return `${prefix}${Date.now().toString(36)}${counter}${Math.floor(Math.random() * 1e6)}`;
}

/** A live (non-demo) US tenant with Twilio + Meta credentials, so the real send paths run against stubbed fetch. */
export async function makeTenant(overrides: Record<string, unknown> = {}): Promise<TenantWithData> {
  const suffix = String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
  const input = tenantInput.parse({
    name: `Test Boutique ${uid()}`,
    niche: "boutique",
    country: "US",
    timezone: "America/New_York",
    quietHoursStart: "21:00",
    quietHoursEnd: "08:00",
    twilioNumber: `+1415${suffix}`,
    twilioAccountSid: "ACtest00000000000000000000000000",
    twilioAuthToken: TWILIO_TOKEN,
    metaPageId: uid("page"),
    metaPageAccessToken: "EAAtestpagetoken",
    instagramAccountId: uid("ig"),
    ownerName: "Jasmine",
    ownerPhone: "+16175550100",
    alertChannels: ["sms"],
    orderLink: "https://shop.example/store",
    catalogItems: [
      { name: "Satin Slip Dress", price: "$58", description: "champagne, black, emerald; XS-XL", category: "Dresses" },
      { name: "Gold Hoop Earrings", price: "$24", description: "18k gold plated", category: "Accessories" },
    ],
    faqs: [
      { question: "Do you ship to Canada?", answer: "Yes, Canada ships in 5-8 days for $15." },
      { question: "What is your return policy?", answer: "Returns within 14 days, unworn with tags." },
    ],
    ...overrides,
  });
  const created = await createTenant(input);
  return (await loadTenant({ id: created.id }))!;
}

export function twilioRequest(path: string, params: Record<string, string>, token = TWILIO_TOKEN, badSignature = false): Request {
  const url = `${BASE}${path}`;
  const signature = badSignature ? "invalid" : computeTwilioSignature(token, url, params);
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Twilio-Signature": signature },
    body: new URLSearchParams(params).toString(),
  });
}

export function metaRequest(payload: unknown, secret = "test-meta-app-secret"): Request {
  const raw = JSON.stringify(payload);
  return new Request(`${BASE}/api/webhooks/meta`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Hub-Signature-256": computeMetaSignature(secret, raw) },
    body: raw,
  });
}

export async function messagesFor(tenantId: string) {
  return prisma.message.findMany({ where: { tenantId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
}

export function randomUsPhone(): string {
  return `+1617${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`;
}
