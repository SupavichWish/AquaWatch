import { LOCALE, TIME_ZONE, USAGE_UNIT } from "./config";

const number = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 });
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
