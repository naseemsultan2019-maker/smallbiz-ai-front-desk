import { env } from "../env";
import { normalizePhone } from "../phone";
import { parseFormBody, resolveTwilioCredentials, validateTwilioSignature } from "../messaging/twilio";
import { loadTenantByTwilioNumber, type TenantWithData } from "../services/conversation";

export interface ParsedTwilioRequest {
  params: Record<string, string>;
  tenant: TenantWithData | null;
  signatureOk: boolean;
}

/**
 * Parses a Twilio webhook, resolves the tenant by the called number (`To`) and validates
 * X-Twilio-Signature with that tenant's (or the global) auth token. The URL used for
 * validation is PUBLIC_BASE_URL + path + query, i.e. exactly what is configured in Twilio.
 */
export async function parseTwilioRequest(req: Request): Promise<ParsedTwilioRequest> {
  const raw = await req.text();
  const params = parseFormBody(raw);
  const to = normalizePhone(params.To ?? params.Called ?? "", "US") ?? params.To ?? "";
  const tenant = to ? await loadTenantByTwilioNumber(to) : null;
  if (!env.validateTwilioSignature) return { params, tenant, signatureOk: true };

  const creds = resolveTwilioCredentials(tenant);
  if (!creds) {
    // No token to validate with: only acceptable outside production.
    return { params, tenant, signatureOk: process.env.NODE_ENV !== "production" };
  }
  const url = new URL(req.url);
  const publicUrl = `${env.publicBaseUrl}${url.pathname}${url.search}`;
  return { params, tenant, signatureOk: validateTwilioSignature(creds.authToken, publicUrl, params, req.headers.get("x-twilio-signature")) };
}
