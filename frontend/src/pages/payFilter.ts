/** Pay on the Applications list: how it reads in the table, and the "at least" filter. */

import type { PayPeriod } from "../api/types";

export interface Pay {
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_period: PayPeriod | null;
}

const PER_YEAR: Record<PayPeriod, number> = { year: 1, month: 12, hour: 2080 };
const UNIT: Record<PayPeriod, string> = { year: "yr", month: "mo", hour: "hr" };
const SIGN: Record<string, string> = { USD: "$", CAD: "CA$", GBP: "£", EUR: "€", AUD: "A$", INR: "₹" };

/** A typed amount: "120000", "120,000", "$120k", "1.5m". Null when it isn't one (or is blank). */
export function parseAmount(text: string): number | null {
  const match = /^\s*[^\d\s]{0,3}\s*(\d[\d,]*(?:\.\d+)?)\s*([km])?\s*$/i.exec(text);
  if (!match?.[1]) return null;
  const number = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(number)) return null;
  const scale = match[2]?.toLowerCase() === "k" ? 1_000 : match[2]?.toLowerCase() === "m" ? 1_000_000 : 1;
  return number * scale;
}

function short(value: number, currency: string): string {
  const sign = SIGN[currency];
  const number =
    value >= 1_000 ? `${Number((value / 1_000).toFixed(value % 1_000 === 0 ? 0 : 1))}k` : Number(value.toFixed(2)).toString();
  return sign ? `${sign}${number}` : `${number} ${currency}`;
}

/** "$120k–$150k / yr", or null when the posting named no pay. */
export function formatPay(pay: Pay): string | null {
  const { salary_min: min, salary_max: max, salary_currency: currency, salary_period: period } = pay;
  if (min === null || max === null || currency === null || period === null) return null;
  const amount = min === max ? short(min, currency) : `${short(min, currency)}–${short(max, currency)}`;
  return `${amount} / ${UNIT[period]}`;
}

/** The top of the range as a yearly figure (hourly pay assumes full time), or null without pay. */
export function annualMax(pay: Pay): number | null {
  if (pay.salary_max === null || pay.salary_period === null) return null;
  return pay.salary_max * PER_YEAR[pay.salary_period];
}

/**
 * Whether an application pays at least ``minimum`` a year: true when the top of its range,
 * made yearly, reaches it. No minimum keeps everything; with one, applications without pay drop out.
 * Currencies are not converted.
 */
export function paysAtLeast(pay: Pay, minimum: number | null): boolean {
  if (minimum === null) return true;
  const top = annualMax(pay);
  return top !== null && top >= minimum;
}
