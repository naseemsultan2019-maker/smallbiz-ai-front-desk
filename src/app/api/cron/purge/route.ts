import { isAuthorizedCron } from "@/lib/cron";
import { errorMessage } from "@/lib/json";
import { purgeExpiredData } from "@/lib/services/gdpr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function run(req: Request) {
  if (!isAuthorizedCron(req)) return new Response("Unauthorized", { status: 401 });
  try {
    return Response.json({ ok: true, ...(await purgeExpiredData()) });
  } catch (err) {
    console.error("[cron] purge failed", errorMessage(err));
    return Response.json({ ok: false, error: errorMessage(err) }, { status: 500 });
  }
}

export const GET = run;
export const POST = run;
