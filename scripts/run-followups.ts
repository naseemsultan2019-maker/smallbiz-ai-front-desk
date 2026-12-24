/**
 * Runs the warm-lead follow-up job once. Use when you host on a VPS/cron instead of
 * Vercel Cron (which calls GET /api/cron/followups). Example crontab, every 10 minutes:
 *
 *   * /10 * * * *  cd /srv/smallbiz && npm run cron:followups >> /var/log/smallbiz-followups.log 2>&1
 *
 * (remove the space in "* /10"; it is only there to keep this comment valid).
 */
import { prisma } from "../src/lib/db";
import { runScheduledJobs } from "../src/lib/services/scheduler";

async function main() {
  const started = new Date();
  const summary = await runScheduledJobs({ now: started, purge: process.argv.includes("--purge") });
  console.log(`[${started.toISOString()}] scheduled jobs`, JSON.stringify(summary));
  if (summary.errors > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
