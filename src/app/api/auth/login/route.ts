import { NextResponse } from "next/server";
import { z } from "zod";
import { createSessionToken, passwordMatches, SESSION_COOKIE, SESSION_TTL_MS } from "@/lib/auth";
import { env } from "@/lib/env";
import { handle, jsonError } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

export const POST = handle(async (req: Request) => {
  const rl = rateLimit(`login:${clientIp(req)}`, 10, 15 * 60_000);
  if (!rl.ok) return jsonError(429, `Too many attempts. Try again in ${rl.retryAfterSec}s.`);
  const { password } = z.object({ password: z.string().min(1).max(200) }).parse(await req.json());
  const expected = env.adminPassword;
  if (!expected) return jsonError(503, "ADMIN_PASSWORD is not configured on the server");
  if (!(await passwordMatches(expected, password))) return jsonError(401, "Wrong password");
  const token = await createSessionToken(env.sessionSecret);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
  return res;
});
