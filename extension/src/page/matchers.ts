/**
 * Option matching for answers whose words rarely appear in the option: a GPA among ranges,
 * a graduation date among seasons or years, a city among search results.
 */
import { normalize } from "./classify";
import { otherNames } from "./places";

const NUMBER = String.raw`(\d+(?:\.\d+)?)`;
const ANSWER_NUMBER = new RegExp(String.raw`^\s*${NUMBER}\s*(?:/\s*\d+(?:\.\d+)?)?\s*$`);
const RANGE = new RegExp(String.raw`${NUMBER}\s*(?:-|–|—|to)\s*${NUMBER}`);
const AT_LEAST = new RegExp(String.raw`${NUMBER}\s*\+|(?:above|over|more than|greater than|at least)\s*${NUMBER}|${NUMBER}\s*(?:and|or)\s*(?:above|higher|up|over)`, "i");
const BELOW = new RegExp(String.raw`(?:below|under|less than)\s*${NUMBER}`, "i");
const AT_MOST = new RegExp(String.raw`${NUMBER}\s*(?:and|or)\s*(?:below|lower|under|less)`, "i");

function firstNumber(match: RegExpMatchArray): number {
  return Number(match.slice(1).find((group) => group !== undefined));
}

/** The numbers an option covers, low to high; ``open`` when "Below 3.0" leaves out 3.0 itself. */
interface Span {
  low: number;
  high: number;
  open?: boolean;
}

function spanOf(option: string): Span | null {
  const range = option.match(RANGE);
  if (range) return { low: Number(range[1]), high: Number(range[2]) };
  const atLeast = option.match(AT_LEAST);
  if (atLeast) return { low: firstNumber(atLeast), high: Infinity };
  const atMost = option.match(AT_MOST);
  if (atMost) return { low: -Infinity, high: firstNumber(atMost) };
  const below = option.match(BELOW);
  if (below) return { low: -Infinity, high: firstNumber(below), open: true };
  // A lone number, maybe with its scale: "3.0", "3.0/4.0".
  const single = option.match(ANSWER_NUMBER);
  return single ? { low: Number(single[1]), high: Number(single[1]) } : null;
}

function holds(span: Span, value: number): boolean {
  return span.low <= value && (span.open ? value < span.high : value <= span.high);
}

function distance(span: Span, value: number): number {
  return value < span.low ? span.low - value : value > span.high ? value - span.high : 0;
}

/**
 * "3.05" in ["3.0 - 3.49", "3.5+", "Below 3.0"]: the option whose range holds the number; else the closest
 * option (the lower one on a tie: "3.0" over "3.1" for 3.05), as long as the number lies within what the
 * options cover together; else -1. null when the answer isn't a number or no option has one, so word
 * matching can try instead.
 */
export function pickNumber(options: string[], answer: string): number | null {
  const asked = answer.match(ANSWER_NUMBER);
  if (!asked || !options.some((option) => /\d/.test(option))) return null;
  const value = Number(asked[1]);
  const spans = options.map((option, index) => ({ index, span: spanOf(option) }));
  const known = spans.filter((s): s is { index: number; span: Span } => s.span !== null);
  const holding = known.find((s) => holds(s.span, value));
  if (holding) return holding.index;
  // Beyond every option ("3.05" among percentages) is a different scale, not a near miss.
  const low = Math.min(...known.map((s) => s.span.low));
  const high = Math.max(...known.map((s) => s.span.high));
  if (!known.length || value < low || value > high) return -1;
  const EPSILON = 1e-9;
  const best = known.reduce((a, b) => {
    const [da, db] = [distance(a.span, value), distance(b.span, value)];
    if (Math.abs(da - db) > EPSILON) return db < da ? b : a;
    return b.span.high < a.span.high ? b : a;
  });
  return best.index;
}

const MONTHS = [
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
]; // prettier-ignore
// The seasons a school term ending in each month might be called.
const SEASONS: string[][] = [
  ["winter", "spring"], ["winter", "spring"], ["winter", "spring"], ["spring"], ["spring"], ["summer"],
  ["summer"], ["summer"], ["fall", "autumn"], ["fall", "autumn"], ["fall", "autumn"], ["fall", "autumn", "winter"],
]; // prettier-ignore
const SEASON_WORDS = new Set(SEASONS.flat());

interface Day {
  year: string;
  /** The months the text names, 1 to 12, in order: none, one, or the two ends of a span ("Sept - Dec"). */
  months: number[];
}

/** 1 to 12 for a month's name or its short form ("aug", "sept"), else 0. */
export function monthOf(word: string): number {
  if (word.length < 3 || !/^[a-z]+$/.test(word)) return 0;
  return MONTHS.findIndex((name) => name.startsWith(word)) + 1;
}

/** The full name of month ``month`` (1 to 12), capitalized: "August". */
export function monthName(month: number): string {
  const name = MONTHS[month - 1] ?? "";
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function dayOf(text: string): Day | null {
  const iso = text.trim().match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?$|^(\d{1,2})\/(\d{4})$/);
  if (iso) return iso[1] ? { year: iso[1], months: [Number(iso[2])] } : { year: iso[4]!, months: [Number(iso[3])] };
  const words = normalize(text).split(" ");
  const year = words.find((w) => /^(19|20)\d\d$/.test(w));
  if (!year) return null;
  return { year, months: words.map(monthOf).filter((m) => m > 0) };
}

function inSpan(month: number, [from, to]: number[]): boolean {
  return from! <= to! ? from! <= month && month <= to! : month >= from! || month <= to!;
}

const GRADUATED = /\b(already|have|has)\s+graduated\b|\bgraduated\s+already\b|\balumn/;

/**
 * "Aug 2024" among dates: the same month, else a span holding it ("May - Aug 2024"), else the same season,
 * else the year alone; for a date already past, "Already graduated" when nothing else fits. Null when the
 * answer isn't a month and year.
 */
export function pickDate(options: string[], answer: string, today = new Date()): number | null {
  const asked = dayOf(answer);
  const month = asked?.months[0];
  if (!asked || !month) return null;
  const read = options.map((option) => ({ day: dayOf(option), text: normalize(option) }));
  const sameYear = read.map((o) => o.day?.year === asked.year);
  const words = (index: number) => read[index]!.text.split(" ");
  const tiers: ((index: number) => boolean)[] = [
    (i) => read[i]!.day!.months.length === 1 && read[i]!.day!.months[0] === month,
    (i) => read[i]!.day!.months.length === 2 && inSpan(month, read[i]!.day!.months),
    (i) => !read[i]!.day!.months.length && words(i).some((w) => SEASONS[month - 1]!.includes(w)),
    (i) => !read[i]!.day!.months.length && !words(i).some((w) => SEASON_WORDS.has(w)),
  ];
  for (const tier of tiers) {
    const index = read.findIndex((_, i) => sameYear[i] && tier(i));
    if (index >= 0) return index;
  }
  const past = Number(asked.year) * 12 + month < today.getFullYear() * 12 + today.getMonth() + 1;
  return past ? read.findIndex((o) => GRADUATED.test(o.text)) : -1;
}

/** The option naming month ``answer`` ("August", "Aug" or "08"), for a month list. */
export function pickMonth(options: string[], answer: string): number {
  const month = Number(answer) || monthOf(normalize(answer));
  if (!month) return -1;
  return options.findIndex((option) => {
    const text = normalize(option);
    return monthOf(text) === month || Number(text) === month;
  });
}

function hasWords(text: string, words: string): boolean {
  return ` ${text} `.includes(` ${words} `);
}

/** "Toronto, ON, Canada": the shortest option naming every part, a part's short or long name included; null for no commas. */
export function pickPlace(options: string[], answer: string): number | null {
  const parts = answer.split(",").map((p) => normalize(p)).filter(Boolean);
  if (parts.length < 2) return null;
  const matches = options
    .map((option, index) => ({ index, text: normalize(option) }))
    .filter((o) => parts.every((part) => [part, ...otherNames(part)].some((name) => hasWords(o.text, name))))
    .sort((a, b) => a.text.length - b.text.length);
  return matches[0]?.index ?? -1;
}

const NEGATED = /\b(not|no|don t|do not|never|non|none)\b/;

/**
 * "No" for "I am not a protected veteran": among options that aren't a way of declining, the only one
 * that says not (for No) or the only one that doesn't (for Yes); -1 when that isn't exactly one, or when
 * nothing on the other side shows the list is split that way ("Maybe" alone is not a Yes).
 */
export function pickByNegation(options: string[], wanted: "yes" | "no", isDecline: (text: string) => boolean): number {
  const usable = options.map((text, index) => ({ index, text: normalize(text) })).filter((o) => o.text && !isDecline(o.text));
  const fits = usable.filter((o) => NEGATED.test(o.text) === (wanted === "no"));
  return fits.length === 1 && usable.length > 1 ? fits[0]!.index : -1;
}
