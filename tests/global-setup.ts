import { execSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbFile = path.join(root, "prisma", "test.db");

/** Creates a brand-new SQLite file for the test run (the old test.db is deleted first; dev.db is never touched). */
export default function setup() {
  for (const f of [dbFile, `${dbFile}-journal`]) if (existsSync(f)) rmSync(f);
  execSync("npx prisma db push --skip-generate", {
    cwd: root,
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: "file:./test.db" },
  });
  return () => {
    for (const f of [dbFile, `${dbFile}-journal`]) if (existsSync(f)) rmSync(f);
  };
}
