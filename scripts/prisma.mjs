/**
 * Runs the Prisma CLI against the right schema: SQLite locally, Postgres whenever DATABASE_URL starts with
 * postgres:// or postgresql://. Prisma can't read the provider from an env var, so for Postgres a copy of
 * prisma/schema.prisma is generated in prisma/postgres/ (git-ignored) with only the provider changed.
 *
 *   node scripts/prisma.mjs generate | db push | studio ...
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(root, ".env");
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

const source = path.join(root, "prisma", "schema.prisma");
let schema = source;
if (/^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? "")) {
  const text = readFileSync(source, "utf8");
  const converted = text.replace(/provider\s*=\s*"sqlite"/, 'provider = "postgresql"');
  if (converted === text) throw new Error('prisma/schema.prisma no longer contains provider = "sqlite"');
  mkdirSync(path.join(root, "prisma", "postgres"), { recursive: true });
  schema = path.join(root, "prisma", "postgres", "schema.prisma");
  writeFileSync(schema, converted);
}

const cli = path.join(root, "node_modules", "prisma", "build", "index.js");
const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2), "--schema", schema], { cwd: root, stdio: "inherit", env: process.env });
process.exit(result.status ?? 1);
