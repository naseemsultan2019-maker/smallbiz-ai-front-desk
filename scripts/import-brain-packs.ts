/**
 * Imports niche brain packs (catalog, FAQs, tone, templates, hours) as tenants.
 *
 *   npm run import:brain-packs -- --dir ./brain-packs/seed/by-locale                 # all locales, all packs, as demo tenants
 *   npm run import:brain-packs -- --locale UK,AU --pack boutique,dental_medspa
 *   npm run import:brain-packs -- --replace                                          # update previously imported tenants in place
 *   npm run import:brain-packs -- --live --owner-phone "+447700900321" --locale UK --pack salon   # a real client starting point
 *
 * Demo imports (the default) never send real messages. Use --live only for a real client,
 * then finish their Twilio/Meta setup in the admin dashboard.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { ZodError } from "zod";
import { importSeed } from "../src/lib/brain-packs/import";
import { prisma } from "../src/lib/db";

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}
const list = (v: string | null) => (v ? new Set(v.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) : null);

async function main() {
  const dir = path.resolve(arg("dir") ?? process.env.BRAIN_PACKS_DIR ?? "brain-packs/seed/by-locale");
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`Seed directory not found: ${dir} (pass --dir)`);
  const locales = list(arg("locale"));
  const packs = list(arg("pack"));
  const live = process.argv.includes("--live");
  const replace = process.argv.includes("--replace");

  const files: string[] = [];
  for (const loc of readdirSync(dir).sort()) {
    const locDir = path.join(dir, loc);
    if (!statSync(locDir).isDirectory() || (locales && !locales.has(loc.toLowerCase()))) continue;
    for (const f of readdirSync(locDir).sort()) {
      // Per-pack files are "NN-<pack>.seed.json"; aggregate files (all-packs.seed.json) duplicate them and are skipped.
      if (!/^\d+-.+\.seed\.json$/.test(f)) continue;
      const key = f.replace(/^\d+-/, "").replace(/\.seed\.json$/, "").toLowerCase();
      if (packs && !packs.has(key)) continue;
      files.push(path.join(locDir, f));
    }
  }
  if (!files.length) throw new Error("No seed files matched");

  let failed = 0;
  for (const file of files) {
    const rel = path.relative(dir, file);
    try {
      const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
      const r = await importSeed(raw, { demo: !live, ownerPhone: arg("owner-phone"), ownerEmail: arg("owner-email"), replace });
      console.log(`${r.action.padEnd(8)} ${r.slug.padEnd(32)} ${r.name}  (${rel})`);
    } catch (err) {
      failed++;
      const detail = err instanceof ZodError ? err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : err instanceof Error ? err.message : String(err);
      console.error(`FAILED   ${rel}: ${detail}`);
    }
  }
  console.log(`\n${files.length - failed}/${files.length} seed files imported${failed ? `, ${failed} failed` : ""}.`);
  if (failed) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
