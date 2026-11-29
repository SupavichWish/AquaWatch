import { LOCALE, NAIVE_TIME_OFFSET, TIME_ZONE, USAGE_UNIT } from "./config";

const number = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat(LOCALE, { notation: "compact", maximumFractionDigits: 1 });
const dayHour = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const weekdayDay = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, weekday: "short", day: "numeric", month: "short" });
const dateTime = new Intl.DateTimeFormat(LOCALE, {
  timeZone: TIME_ZONE, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});
const time = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, day: "numeric", month: "short" });

const toDate = (value: string | number) => new Date(value);

export const formatNumber = (n: number) => number.format(n);
export const formatUsage = (n: number) => `${number.format(n)} ${USAGE_UNIT}`;
export const formatDateTime = (v: string | number) => dateTime.format(toDate(v));
export const formatTime = (v: string | number) => time.format(toDate(v));
export const formatDay = (v: string | number) => day.format(toDate(v));

/** Isolation Forest score with a typographic minus sign. */
export const formatScore = (n: number) => n.toFixed(3).replace("-", "−");

/** Short axis labels for big numbers, e.g. 93,206 → "93.2K". */
export const formatCompact = (n: number) => compact.format(n);
export const formatWeekdayDay = (v: string | number) => weekdayDay.format(toDate(v));
export const formatDayHour = (v: string | number) => dayHour.format(toDate(v));

// Local time offset in ms (TIME_ZONE has no daylight saving), so days and hours start at local midnight.
const [, sign, hh, mm] = NAIVE_TIME_OFFSET.match(/([+-])(\d{2}):?(\d{2})/)!;
export const LOCAL_OFFSET_MS = (sign === "-" ? -1 : 1) * (Number(hh) * 60 + Number(mm)) * 60_000;

/** Start (ms) of the local hour or day containing `t`. */
export const startOf = (t: number, sizeMs: number) => Math.floor((t + LOCAL_OFFSET_MS) / sizeMs) * sizeMs - LOCAL_OFFSET_MS;
