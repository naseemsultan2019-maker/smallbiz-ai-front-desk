export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Liveness check for the host and for the free keep-awake ping (docs/ZERO_COST_LAUNCH.md).
 * It deliberately never touches the database: a ping every 10 minutes would otherwise keep a free Neon database
 * running all month and use up its free compute hours.
 */
export function GET() {
  return Response.json({ ok: true });
}
