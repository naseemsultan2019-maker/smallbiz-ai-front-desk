import { prisma } from "../db";
import { env } from "../env";
import { errorMessage } from "../json";
import { runFollowUps, type FollowUpRunSummary } from "./followup";
import { purgeExpiredData } from "./gdpr";
import { recoverMissedReplies, type RecoverySummary } from "./reply-queue";

export const LAST_RUN_KEY = "scheduler:last-run";
const LAST_PURGE_KEY = "scheduler:last-purge";
const PURGE_EVERY_MS = 20 * 3600_000;

async function stamp(key: string, at: Date): Promise<void> {
  await prisma.systemState.upsert({ where: { key }, create: { key, value: at.toISOString() }, update: { value: at.toISOString() } });
}

export async function lastRun(key: string = LAST_RUN_KEY): Promise<Date | null> {
  const row = await prisma.systemState.findUnique({ where: { key } });
  const at = row ? new Date(row.value) : null;
  return at && !Number.isNaN(at.getTime()) ? at : null;
}

export interface ScheduledSummary extends FollowUpRunSummary {
  recovery: RecoverySummary;
  purged: Awaited<ReturnType<typeof purgeExpiredData>> | null;
}

/**
 * Everything that has to happen on a timer. Called by the built-in scheduler, by /api/cron/followups (Vercel Cron or any
 * external pinger) and by `npm run cron:followups`. Running two of them at once is safe: every send is claimed atomically.
 */
export async function runScheduledJobs(opts: { now?: Date; purge?: boolean | "daily" } = {}): Promise<ScheduledSummary> {
  const now = opts.now ?? new Date();
  const recovery = await recoverMissedReplies(now);
  const followUps = await runFollowUps(now);
  let purge = opts.purge === true;
  if (opts.purge === "daily") {
    const last = await lastRun(LAST_PURGE_KEY);
    purge = !last || now.getTime() - last.getTime() > PURGE_EVERY_MS;
  }
  const purged = purge ? await purgeExpiredData(now) : null;
  if (purged) await stamp(LAST_PURGE_KEY, now);
  await stamp(LAST_RUN_KEY, now);
  return { ...followUps, recovery, purged };
}

const globalForScheduler = globalThis as unknown as { schedulerStarted?: boolean };

/** Starts the in-process timer when SCHEDULER_MINUTES is set, so a single always-on server needs no external cron. */
export function startScheduler(): void {
  const minutes = env.schedulerMinutes;
  if (!minutes || globalForScheduler.schedulerStarted) return;
  globalForScheduler.schedulerStarted = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const summary = await runScheduledJobs({ purge: "daily" });
      if (summary.sent || summary.recovery.recovered || summary.errors || summary.recovery.errors) console.log("[scheduler]", JSON.stringify(summary));
    } catch (err) {
      console.error("[scheduler] run failed", errorMessage(err));
    } finally {
      running = false;
    }
  };
  // Shortly after a (re)start, pick up replies the previous process was in the middle of.
  setTimeout(() => void tick(), 150_000).unref();
  setInterval(() => void tick(), minutes * 60_000).unref();
  console.log(`[scheduler] running every ${minutes} min`);
}
