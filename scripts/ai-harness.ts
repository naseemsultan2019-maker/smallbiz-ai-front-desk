/**
 * 30-case AI reliability harness.
 *
 *   npm run harness                      # offline deterministic responder (no keys needed)
 *   ANTHROPIC_API_KEY=... npm run harness # the real model, same cases and scoring
 *   npm run harness -- --json            # machine-readable report
 *   npm run harness -- --only 4,18,25    # run selected cases
 *
 * Exits non-zero when any case fails, so it can gate a deploy.
 */
import { HARNESS_CASES } from "../src/lib/ai/harness/cases";
import { formatReport, runHarness } from "../src/lib/ai/harness/run";

async function main() {
  const args = process.argv.slice(2);
  const onlyIdx = args.indexOf("--only");
  const only = onlyIdx >= 0 ? new Set((args[onlyIdx + 1] ?? "").split(",").map((n) => Number(n.trim()))) : null;
  const cases = only ? HARNESS_CASES.filter((c) => only.has(c.id)) : HARNESS_CASES;
  if (cases.length === 0) throw new Error("No matching cases");
  const report = await runHarness({ cases, concurrency: Number(process.env.HARNESS_CONCURRENCY ?? "4") });
  console.log(args.includes("--json") ? JSON.stringify(report, null, 2) : formatReport(report));
  if (report.passed !== report.total) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
