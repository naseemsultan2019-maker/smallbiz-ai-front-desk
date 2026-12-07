import { describe, expect, it } from "vitest";
import { HARNESS_CASES } from "@/lib/ai/harness/cases";
import { formatReport, runHarness } from "@/lib/ai/harness/run";

describe("34-case AI reliability harness (offline responder)", () => {
  it("has exactly 30 uniquely numbered cases", () => {
    expect(HARNESS_CASES).toHaveLength(34);
    expect(new Set(HARNESS_CASES.map((c) => c.id)).size).toBe(34);
  });

  it("scores 34/34", async () => {
    const report = await runHarness({ now: new Date("2026-06-10T16:00:00Z") });
    if (report.passed !== report.total) console.log(formatReport(report));
    expect(report.provider).toBe("fallback");
    expect(report.passed).toBe(34);
  });
});
