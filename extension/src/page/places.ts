/** Short and long names of the same place, so "ON" picks "Ontario" and "USA" picks "United States of America". */
import { normalize } from "./classify";

const PROVINCES: [string, ...string[]][] = [
  // Canadian provinces and territories
  ["ab", "alberta"], ["bc", "british columbia"], ["mb", "manitoba"], ["nb", "new brunswick"],
  ["nl", "newfoundland and labrador", "newfoundland"], ["ns", "nova scotia"], ["nt", "northwest territories"],
  ["nu", "nunavut"], ["on", "ontario"], ["pe", "prince edward island"], ["qc", "quebec"], ["sk", "saskatchewan"],
  ["yt", "yukon"],
]; // prettier-ignore

const STATES: [string, ...string[]][] = [
  // US states
  ["al", "alabama"], ["ak", "alaska"], ["az", "arizona"], ["ar", "arkansas"], ["ca", "california"], ["co", "colorado"],
  ["ct", "connecticut"], ["de", "delaware"], ["dc", "district of columbia"], ["fl", "florida"], ["ga", "georgia"],
  ["hi", "hawaii"], ["id", "idaho"], ["il", "illinois"], ["in", "indiana"], ["ia", "iowa"], ["ks", "kansas"],
  ["ky", "kentucky"], ["la", "louisiana"], ["me", "maine"], ["md", "maryland"], ["ma", "massachusetts"],
  ["mi", "michigan"], ["mn", "minnesota"], ["ms", "mississippi"], ["mo", "missouri"], ["mt", "montana"],
  ["ne", "nebraska"], ["nv", "nevada"], ["nh", "new hampshire"], ["nj", "new jersey"], ["nm", "new mexico"],
  ["ny", "new york"], ["nc", "north carolina"], ["nd", "north dakota"], ["oh", "ohio"], ["ok", "oklahoma"],
  ["or", "oregon"], ["pa", "pennsylvania"], ["ri", "rhode island"], ["sc", "south carolina"], ["sd", "south dakota"],
  ["tn", "tennessee"], ["tx", "texas"], ["ut", "utah"], ["vt", "vermont"], ["va", "virginia"], ["wa", "washington"],
  ["wv", "west virginia"], ["wi", "wisconsin"], ["wy", "wyoming"],
]; // prettier-ignore

const COUNTRIES: [string, ...string[]][] = [
  // Countries forms spell more than one way
  ["usa", "united states of america", "united states", "us"],
  ["uk", "united kingdom", "great britain", "gb"],
  ["uae", "united arab emirates"],
]; // prettier-ignore

const NAMES = [...PROVINCES, ...STATES, ...COUNTRIES];

const BY_NAME = new Map<string, string[]>();
for (const names of NAMES) {
  for (const name of names) BY_NAME.set(name, names.filter((other) => other !== name));
}

/** The other names of the place ``text`` names; empty when it isn't one of them. */
export function otherNames(text: string): string[] {
  return BY_NAME.get(normalize(text)) ?? [];
}

const PROVINCE_NAMES = new Set(PROVINCES.flat());
const STATE_NAMES = new Set(STATES.flat());

/** ``country`` and its other names, normalized: "USA" -> usa, united states of america, united states, us. */
function namesOf(country: string): string[] {
  const name = normalize(country);
  return name ? [name, ...otherNames(name)] : [];
}

function hasWords(text: string, words: string): boolean {
  return ` ${text} `.includes(` ${words} `);
}

/**
 * Which of ``countries`` the job at ``place`` is in, or "" when none can be told. ``place`` is the
 * posting's location line, e.g. "Toronto, ON" or "Remote - United States". Parts are read in order
 * and the first that names a country (or a province or state of one) wins.
 */
export function countryFor(place: string, countries: string[]): string {
  const find = (test: (names: string[]) => boolean) => countries.find((c) => test(namesOf(c))) ?? "";
  for (const part of place.split(/[,;|·•/()\n]|\s[-–—]\s/)) {
    const text = normalize(part);
    if (!text) continue;
    const named = find((names) => names.some((name) => name.length > 2 && hasWords(text, name)));
    if (named) return named;
    if (PROVINCE_NAMES.has(text)) {
      const canada = find((names) => names.includes("canada"));
      if (canada) return canada;
    }
    if (STATE_NAMES.has(text)) {
      const usa = find((names) => names.includes("usa"));
      if (usa) return usa;
    }
    const short = find((names) => names.some((name) => name.length <= 2 && text === name));
    if (short) return short;
  }
  return "";
}
