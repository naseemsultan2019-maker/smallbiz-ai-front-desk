import { beforeEach, describe, expect, it, vi } from "vitest";

const parse = vi.fn();

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { parse };
  },
}));

const { AnthropicProvider } = await import("@/lib/ai/providers/anthropic");
const { env } = await import("@/lib/env");

const catalog = { catalog: [{ name: "Haircut", price: "₱250", description: "", category: "Hair" }], faqs: [] };
const ok = { stop_reason: "end_turn", parsed_output: catalog };

describe("Anthropic model choice and fallback", () => {
  beforeEach(() => parse.mockReset());

  it("defaults to Haiku with a Sonnet fallback", () => {
    delete process.env.ANTHROPIC_MODEL;
    delete process.env.ANTHROPIC_FALLBACK_MODEL;
    expect(env.anthropicModel).toBe("claude-haiku-5-5");
    expect(env.anthropicFallbackModel).toBe("claude-sonnet-5-5");
    process.env.ANTHROPIC_FALLBACK_MODEL = "none";
    expect(env.anthropicFallbackModel).toBeUndefined();
    delete process.env.ANTHROPIC_FALLBACK_MODEL;
  });

  it("uses the main model when its answer is usable", async () => {
    parse.mockResolvedValueOnce(ok);
    const result = await new AnthropicProvider("k", "main", "backup").structureCatalog("Haircut 250");
    expect(result).toEqual(catalog);
    expect(parse).toHaveBeenCalledTimes(1);
    expect(parse).toHaveBeenCalledWith(expect.objectContaining({ model: "main" }));
  });

  it.each([
    ["refusal", { stop_reason: "refusal", parsed_output: null }],
    ["truncated", { stop_reason: "max_tokens", parsed_output: null }],
    ["unparseable", { stop_reason: "end_turn", parsed_output: null }],
  ])("tries the fallback model once after a %s answer", async (_label, bad) => {
    parse.mockResolvedValueOnce(bad).mockResolvedValueOnce(ok);
    const result = await new AnthropicProvider("k", "main", "backup").structureCatalog("Haircut 250");
    expect(result).toEqual(catalog);
    expect(parse.mock.calls.map((c) => c[0].model)).toEqual(["main", "backup"]);
  });

  it("does not try the fallback model after a network or API error", async () => {
    parse.mockRejectedValueOnce(new Error("connection reset"));
    await expect(new AnthropicProvider("k", "main", "backup").structureCatalog("x")).rejects.toThrow("connection reset");
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it("gives up after the fallback model also fails, so the offline responder can answer", async () => {
    parse.mockResolvedValue({ stop_reason: "refusal", parsed_output: null });
    await expect(new AnthropicProvider("k", "main", "backup").structureCatalog("x")).rejects.toThrow(/backup declined/);
    expect(parse).toHaveBeenCalledTimes(2);
  });

  it("skips the fallback when it is turned off or the same as the main model", async () => {
    parse.mockResolvedValue({ stop_reason: "refusal", parsed_output: null });
    await expect(new AnthropicProvider("k", "main", null).structureCatalog("x")).rejects.toThrow(/main declined/);
    await expect(new AnthropicProvider("k", "main", "main").structureCatalog("x")).rejects.toThrow(/main declined/);
    expect(parse).toHaveBeenCalledTimes(2);
  });
});
