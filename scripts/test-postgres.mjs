/**
 * Runs the whole test suite on Postgres, the production database:
 *   TEST_DATABASE_URL="postgresql://user:pass@localhost:5432/smallbiz_test" npm run test:postgres
 * Use an empty throwaway database whose name contains "test". The Prisma client is put back for your own DATABASE_URL after.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const url = process.env.TEST_DATABASE_URL ?? "";
if (!/^postgres(ql)?:\/\//.test(url)) {
  console.error("Set TEST_DATABASE_URL to an empty Postgres database whose name contains \"test\".");
  process.exit(1);
}
const run = (args, env) => spawnSync(process.execPath, args, { cwd: root, stdio: "inherit", env }).status ?? 1;
const generate = [path.join(root, "scripts", "prisma.mjs"), "generate"];
let status = run(generate, { ...process.env, DATABASE_URL: url });
if (status === 0) status = run([path.join(root, "node_modules", "vitest", "vitest.mjs"), "run", ...process.argv.slice(2)], process.env);
const restored = run(generate, process.env);
process.exit(status || restored);
