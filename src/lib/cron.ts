import { env } from "./env";

/** Accepts `Authorization: Bearer <CRON_SECRET>` (Vercel Cron sends this) or `?secret=`. */
export function isAuthorizedCron(req: Request): boolean {
  const secret = env.cronSecret;
  if (!secret) return process.env.NODE_ENV !== "production";
  const header = req.headers.get("authorization");
  if (header === `Bearer ${secret}`) return true;
  return new URL(req.url).searchParams.get("secret") === secret;
}
