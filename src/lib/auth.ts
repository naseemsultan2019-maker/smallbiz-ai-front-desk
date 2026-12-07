/**
 * Admin session tokens: "<expiresAtMs>.<hex HMAC-SHA256(expiresAtMs, SESSION_SECRET)>".
 * Uses Web Crypto so it runs in both the Edge middleware and Node route handlers.
 */
export const SESSION_COOKIE = "sb_admin";
export const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;

const encoder = new TextEncoder();

async function hmacHex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createSessionToken(secret: string, now = Date.now()): Promise<string> {
  const exp = String(now + SESSION_TTL_MS);
  return `${exp}.${await hmacHex(secret, exp)}`;
}

export async function verifySessionToken(secret: string, token: string | undefined | null, now = Date.now()): Promise<boolean> {
  if (!secret || !token) return false;
  const [exp, sig] = token.split(".");
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < now) return false;
  return constantTimeEqual(sig, await hmacHex(secret, exp));
}

export async function passwordMatches(expected: string, given: string): Promise<boolean> {
  // Compare HMACs so the comparison is constant-time regardless of length.
  const [a, b] = await Promise.all([hmacHex("pw", expected), hmacHex("pw", given)]);
  return constantTimeEqual(a, b);
}
