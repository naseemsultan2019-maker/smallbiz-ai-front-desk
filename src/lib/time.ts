import { DateTime } from "luxon";
import { safeJsonParse } from "./json";

export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type DayKey = (typeof DAY_KEYS)[number];
export type BusinessHours = Partial<Record<DayKey, Array<[string, string]>>>;

export interface HoursConfig {
  timezone: string;
  businessHours: string; // JSON BusinessHours
  quietHoursStart: string; // "HH:mm"
  quietHoursEnd: string; // "HH:mm"
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidHHMM(v: string): boolean {
  return HHMM.test(v);
}

export function isValidTimezone(tz: string): boolean {
  return DateTime.now().setZone(tz).isValid;
}

function toMinutes(hhmm: string): number {
  const m = HHMM.exec(hhmm);
  if (!m) return -1;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function parseBusinessHours(raw: string): BusinessHours {
  const parsed = safeJsonParse<BusinessHours>(raw, {});
  const out: BusinessHours = {};
  for (const day of DAY_KEYS) {
    const ranges = parsed[day];
    if (!Array.isArray(ranges)) continue;
    out[day] = ranges.filter(
      (r): r is [string, string] => Array.isArray(r) && r.length === 2 && isValidHHMM(r[0]) && isValidHHMM(r[1]),
    );
  }
  return out;
}

function localNow(cfg: HoursConfig, at: Date): DateTime {
  const zone = isValidTimezone(cfg.timezone) ? cfg.timezone : "UTC";
  return DateTime.fromJSDate(at).setZone(zone);
}

/** True when `at` falls inside one of the tenant's open ranges (supports overnight ranges like 18:00-02:00). */
export function isWithinBusinessHours(cfg: HoursConfig, at: Date = new Date()): boolean {
  const hours = parseBusinessHours(cfg.businessHours);
  const local = localNow(cfg, at);
  const minutes = local.hour * 60 + local.minute;
  const today = DAY_KEYS[local.weekday - 1]!;
  const yesterday = DAY_KEYS[(local.weekday + 5) % 7]!;

  for (const [open, close] of hours[today] ?? []) {
    const o = toMinutes(open);
    const c = toMinutes(close);
    if (c > o && minutes >= o && minutes < c) return true;
    if (c <= o && minutes >= o) return true; // overnight, before midnight
  }
  for (const [open, close] of hours[yesterday] ?? []) {
    const o = toMinutes(open);
    const c = toMinutes(close);
    if (c <= o && minutes < c) return true; // overnight, after midnight
  }
  return false;
}

/** Quiet hours window (e.g. 21:00 -> 08:00). When start === end quiet hours are disabled. */
export function isQuietHours(cfg: HoursConfig, at: Date = new Date()): boolean {
  const s = toMinutes(cfg.quietHoursStart);
  const e = toMinutes(cfg.quietHoursEnd);
  if (s < 0 || e < 0 || s === e) return false;
  const local = localNow(cfg, at);
  const m = local.hour * 60 + local.minute;
  return s < e ? m >= s && m < e : m >= s || m < e;
}

/** Earliest moment at or after `at` that is outside quiet hours. */
export function nextAllowedSendTime(cfg: HoursConfig, at: Date = new Date()): Date {
  if (!isQuietHours(cfg, at)) return at;
  const local = localNow(cfg, at);
  const e = toMinutes(cfg.quietHoursEnd);
  let candidate = local.set({ hour: Math.floor(e / 60), minute: e % 60, second: 0, millisecond: 0 });
  if (candidate <= local) candidate = candidate.plus({ days: 1 });
  return candidate.toJSDate();
}

/** Short human description of today's hours, used in prompts. */
export function describeHours(cfg: HoursConfig): string {
  const hours = parseBusinessHours(cfg.businessHours);
  const label: Record<DayKey, string> = {
    mon: "Mon",
    tue: "Tue",
    wed: "Wed",
    thu: "Thu",
    fri: "Fri",
    sat: "Sat",
    sun: "Sun",
  };
  return DAY_KEYS.map((d) => {
    const ranges = hours[d] ?? [];
    return `${label[d]}: ${ranges.length ? ranges.map(([o, c]) => `${o}-${c}`).join(", ") : "closed"}`;
  }).join("; ");
}

export function formatLocal(cfg: HoursConfig, at: Date = new Date()): string {
  return localNow(cfg, at).toFormat("cccc, LLL d, h:mm a");
}
