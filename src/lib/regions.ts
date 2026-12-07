/**
 * Country profiles for the markets served (US, CA, UK, IE, AU, NZ and EU).
 * Drives phone normalisation, currency, compliance wording and quiet-hour defaults.
 */
export interface CountryProfile {
  code: string;
  name: string;
  dialCode: string;
  /** National trunk prefix stripped when converting to E.164 (e.g. UK "07700..." -> "+447700..."). */
  trunkPrefix: string | null;
  /** National significant number lengths (without trunk prefix) considered valid. */
  nsnLengths: number[];
  currency: string;
  defaultTimezone: string;
  quietHours: [string, string];
  /** Whether a "Msg & data rates may apply" disclosure is customary/required (US/CA CTIA). */
  ratesDisclosure: boolean;
  /** Alphanumeric sender IDs are supported for one-way messages. */
  alphaSenderAllowed: boolean;
  /** Extra local-language opt-out words honoured in addition to STOP etc. */
  extraStopWords: string[];
}

export const COUNTRIES: Record<string, CountryProfile> = {
  US: { code: "US", name: "United States", dialCode: "1", trunkPrefix: null, nsnLengths: [10], currency: "USD", defaultTimezone: "America/New_York", quietHours: ["21:00", "08:00"], ratesDisclosure: true, alphaSenderAllowed: false, extraStopWords: [] },
  CA: { code: "CA", name: "Canada", dialCode: "1", trunkPrefix: null, nsnLengths: [10], currency: "CAD", defaultTimezone: "America/Toronto", quietHours: ["21:00", "08:00"], ratesDisclosure: true, alphaSenderAllowed: false, extraStopWords: ["ARRET", "ARRÊT"] },
  GB: { code: "GB", name: "United Kingdom", dialCode: "44", trunkPrefix: "0", nsnLengths: [9, 10], currency: "GBP", defaultTimezone: "Europe/London", quietHours: ["20:00", "08:00"], ratesDisclosure: false, alphaSenderAllowed: true, extraStopWords: [] },
  IE: { code: "IE", name: "Ireland", dialCode: "353", trunkPrefix: "0", nsnLengths: [7, 8, 9], currency: "EUR", defaultTimezone: "Europe/Dublin", quietHours: ["20:00", "08:00"], ratesDisclosure: false, alphaSenderAllowed: true, extraStopWords: [] },
  AU: { code: "AU", name: "Australia", dialCode: "61", trunkPrefix: "0", nsnLengths: [9], currency: "AUD", defaultTimezone: "Australia/Sydney", quietHours: ["20:00", "09:00"], ratesDisclosure: false, alphaSenderAllowed: true, extraStopWords: [] },
  NZ: { code: "NZ", name: "New Zealand", dialCode: "64", trunkPrefix: "0", nsnLengths: [8, 9, 10], currency: "NZD", defaultTimezone: "Pacific/Auckland", quietHours: ["20:00", "09:00"], ratesDisclosure: false, alphaSenderAllowed: true, extraStopWords: [] },
  DE: { code: "DE", name: "Germany", dialCode: "49", trunkPrefix: "0", nsnLengths: [10, 11], currency: "EUR", defaultTimezone: "Europe/Berlin", quietHours: ["20:00", "08:00"], ratesDisclosure: false, alphaSenderAllowed: true, extraStopWords: ["STOPP", "ABMELDEN"] },
  FR: { code: "FR", name: "France", dialCode: "33", trunkPrefix: "0", nsnLengths: [9], currency: "EUR", defaultTimezone: "Europe/Paris", quietHours: ["20:00", "08:00"], ratesDisclosure: false, alphaSenderAllowed: true, extraStopWords: ["ARRET", "ARRÊT", "DESABONNER", "DÉSABONNER"] },
  ES: { code: "ES", name: "Spain", dialCode: "34", trunkPrefix: null, nsnLengths: [9], currency: "EUR", defaultTimezone: "Europe/Madrid", quietHours: ["21:00", "09:00"], ratesDisclosure: false, alphaSenderAllowed: true, extraStopWords: ["BAJA", "PARAR"] },
  IT: { code: "IT", name: "Italy", dialCode: "39", trunkPrefix: null, nsnLengths: [9, 10], currency: "EUR", defaultTimezone: "Europe/Rome", quietHours: ["21:00", "09:00"], ratesDisclosure: false, alphaSenderAllowed: true, extraStopWords: ["ANNULLA", "DISISCRIVI"] },
  NL: { code: "NL", name: "Netherlands", dialCode: "31", trunkPrefix: "0", nsnLengths: [9], currency: "EUR", defaultTimezone: "Europe/Amsterdam", quietHours: ["20:00", "08:00"], ratesDisclosure: false, alphaSenderAllowed: true, extraStopWords: ["AFMELDEN"] },
};

export const SUPPORTED_COUNTRIES = Object.keys(COUNTRIES);
export const SUPPORTED_CURRENCIES = ["USD", "CAD", "GBP", "EUR", "AUD", "NZD"];

export function countryProfile(code: string | null | undefined): CountryProfile {
  return COUNTRIES[(code ?? "US").toUpperCase()] ?? COUNTRIES.US!;
}

/** Country of an E.164 number (best effort, by dial code). */
export function countryOfE164(e164: string): CountryProfile | null {
  const digits = e164.replace(/^\+/, "");
  const sorted = Object.values(COUNTRIES).sort((a, b) => b.dialCode.length - a.dialCode.length);
  return sorted.find((c) => digits.startsWith(c.dialCode)) ?? null;
}

export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: amount % 1 === 0 ? 0 : 2 }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}
