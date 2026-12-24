import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbFile = path.join(root, "prisma", "test.db");

/**
 * SQLite (default): a brand-new file for every run; dev.db is never touched.
 * Postgres (TEST_DATABASE_URL, see `npm run test:postgres`): an EMPTY database whose name contains "test".
 */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL || "file:./test.db";
  const postgres = /^postgres(ql)?:\/\//.test(url);
  if (postgres && !new URL(url).pathname.includes("test")) throw new Error('TEST_DATABASE_URL must name a database containing "test"');
  const clean = () => {
    if (postgres) return;
    for (const f of [dbFile, `${dbFile}-journal`]) if (existsSync(f)) rmSync(f);
  };
  clean();
  execFileSync(process.execPath, [path.join(root, "scripts", "prisma.mjs"), "db", "push", "--skip-generate"], {
    cwd: root,
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: url },
  });
  return clean;
}
