import { countryOfE164, countryProfile } from "./regions";

/**
 * Normalise a phone number to E.164.
 *  - "+44 7700 900123", "+44 (0)7700 900123", "0044 7700 900123" -> +447700900123
 *  - national format is interpreted using `defaultCountry` ("07700 900123" with GB -> +447700900123)
 *  - 10-digit numbers default to NANP (+1) when the default country is US/CA
 * Returns null for anything that cannot be a valid E.164 number (e.g. "anonymous", short codes).
 */
export function normalizePhone(input: string | null | undefined, defaultCountry = "US"): string | null {
  if (!input) return null;
  let trimmed = input.trim();
  if (trimmed.toLowerCase().startsWith("whatsapp:")) trimmed = trimmed.slice("whatsapp:".length).trim();
  if (!/\d/.test(trimmed)) return null;
  if (/[a-z]/i.test(trimmed.replace(/\s*(ext|x)\.?\s*\d+$/i, ""))) return null;
  // "+44 (0)7700 900123" is a common UK/EU business-card style: the "(0)" trunk prefix must be dropped.
  trimmed = trimmed.replace(/^(\+|00)(\d{1,3})\s*\(0\)\s*/, "$1$2 ");
  let digits = trimmed.replace(/\s*(ext|x)\.?\s*\d+$/i, "").replace(/\D/g, "");
  const hasPlus = trimmed.startsWith("+");

  if (!hasPlus && digits.startsWith("00")) {
    digits = digits.slice(2);
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  }
  if (hasPlus) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;

  const country = countryProfile(defaultCountry);
  if (country.dialCode === "1") {
    if (digits.length === 10) return `+1${digits}`;
    if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  } else {
    let nsn = digits;
    if (country.trunkPrefix && nsn.startsWith(country.trunkPrefix)) nsn = nsn.slice(country.trunkPrefix.length);
    if (country.nsnLengths.includes(nsn.length)) return `+${country.dialCode}${nsn}`;
    if (digits.startsWith(country.dialCode) && country.nsnLengths.includes(digits.length - country.dialCode.length)) return `+${digits}`;
  }
  return digits.length >= 11 && digits.length <= 15 ? `+${digits}` : null;
}

/** Human readable format: (555) 123-4567 for NANP, "+44 7700 900123" style otherwise. */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  const nanp = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  if (nanp) return `(${nanp[1]}) ${nanp[2]}-${nanp[3]}`;
  // Philippine mobiles: +63 917 123 4567 (how Filipinos read them back, minus the leading 0)
  const phMobile = /^\+63(9\d{2})(\d{3})(\d{4})$/.exec(e164);
  if (phMobile) return `+63 ${phMobile[1]} ${phMobile[2]} ${phMobile[3]}`;
  const c = countryOfE164(e164);
  if (!c) return e164;
  const rest = e164.slice(1 + c.dialCode.length);
  const groups = rest.length > 6 ? [rest.slice(0, rest.length - 6), rest.slice(-6, -3), rest.slice(-3)] : [rest];
  return `+${c.dialCode} ${groups.join(" ")}`;
}
