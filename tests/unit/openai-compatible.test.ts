import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAIProvider } from "@/lib/ai/providers/openai";
import { systemChecks } from "@/lib/services/diagnostics";

describe("OpenAI-compatible providers (Groq's free plan)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPENAI_BASE_URL;
    delete process.env.OPENAI_API_KEY;
    process.env.AI_PROVIDER = "fallback";
  });

  it("sends requests to OPENAI_BASE_URL and turns a used-up quota into a clear failed check", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      urls.push(input instanceof Request ? input.url : String(input));
      return Response.json({ error: { message: "Rate limit reached for requests per day" } }, { status: 429, headers: { "retry-after-ms": "1" } });
    });
    process.env.AI_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "gsk_test";
    process.env.OPENAI_BASE_URL = "https://api.groq.com/openai/v1";
    expect(new OpenAIProvider("gsk_test").name).toBe("openai");
    const ai = (await systemChecks()).find((c) => c.id === "ai")!;
    expect(ai).toMatchObject({ status: "fail", detail: expect.stringContaining("Rate limit") });
    expect(urls.every((u) => u.startsWith("https://api.groq.com/openai/v1/"))).toBe(true);
    expect(urls.length).toBeGreaterThan(0);
  });
});
