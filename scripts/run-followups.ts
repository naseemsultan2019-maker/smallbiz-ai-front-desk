/**
 * Runs the warm-lead follow-up job once. Use when you host on a VPS/cron instead of
 * Vercel Cron (which calls GET /api/cron/followups). Example crontab, every 10 minutes:
 *
 *   * /10 * * * *  cd /srv/smallbiz && npm run cron:followups >> /var/log/smallbiz-followups.log 2>&1
 *
 * (remove the space in "* /10"; it is only there to keep this comment valid).
 */
import { prisma } from "../src/lib/db";
import { runFollowUps } from "../src/lib/services/followup";
import { purgeExpiredData } from "../src/lib/services/gdpr";

async function main() {
  const started = new Date();
  const summary = await runFollowUps(started);
  console.log(`[${started.toISOString()}] follow-ups`, JSON.stringify(summary));
  if (process.argv.includes("--purge")) {
    const purged = await purgeExpiredData(started);
    console.log(`[${started.toISOString()}] retention purge`, JSON.stringify(purged));
  }
  if (summary.errors > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
