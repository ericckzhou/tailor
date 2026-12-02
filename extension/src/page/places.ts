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

// Countries a job's place may name, besides those above: enough to tell "Berlin, Germany" is abroad.
const OTHER_COUNTRIES = new Set([
  "canada", "mexico", "brazil", "argentina", "chile", "colombia", "peru", "ireland", "england", "scotland", "wales",
  "france", "germany", "spain", "portugal", "italy", "netherlands", "belgium", "switzerland", "austria", "sweden",
  "norway", "denmark", "finland", "poland", "czech republic", "czechia", "romania", "hungary", "greece", "turkey",
  "israel", "india", "pakistan", "china", "hong kong", "taiwan", "japan", "korea", "south korea", "singapore",
  "malaysia", "philippines", "vietnam", "thailand", "indonesia", "australia", "new zealand", "south africa",
  "nigeria", "kenya", "egypt", "saudi arabia", "qatar", "estonia", "lithuania", "latvia", "ukraine", "serbia",
]); // prettier-ignore

// Canadian cities postings often name alone ("Mississauga"): a job there is in Canada.
const CANADIAN_CITIES = new Set([
  "toronto", "mississauga", "brampton", "markham", "vaughan", "richmond hill", "oakville",
  "pickering", "ajax", "whitby", "oshawa", "newmarket", "kitchener",
  "guelph", "ottawa", "barrie", "sudbury", "montreal", "laval", "quebec city",
  "gatineau", "vancouver", "burnaby", "calgary", "edmonton", "winnipeg",
  "regina", "saskatoon", "halifax", "moncton", "fredericton", "st johns", "charlottetown", "north york",
  "scarborough", "etobicoke", "greater toronto area", "gta",
]); // prettier-ignore

function partsOf(place: string): string[] {
  return place.split(/[,;|·•/()\n]|\s[-–—]\s/).map(normalize).filter(Boolean);
}

/** Whether a part of ``place`` names a country, province or state (a city alone doesn't). */
function namesARegion(place: string): boolean {
  return partsOf(place).some((text) => BY_NAME.has(text) || OTHER_COUNTRIES.has(text));
}

/**
 * The country of ``countries`` a job at ``place`` is in; ``elsewhere`` when the place names another
 * country, province or state; "" when it can't be told (a bare city, "Remote"), which leaves the
 * work questions to the user. A place naming the user's own city or region is in their country.
 */
export function jobCountryFor(
  place: string,
  countries: string[],
  home: { city?: string; region?: string; country?: string },
  elsewhere: string,
): string {
  if (!place.trim()) return "";
  const named = countryFor(place, countries);
  if (named) return named;
  const homeCountry = countryFor(home.country ?? "", countries);
  const text = normalize(place);
  const atHome = [home.city, home.region].some((p) => {
    const name = normalize(p ?? "");
    return name.length > 2 && hasWords(text, name);
  });
  if (homeCountry && atHome) return homeCountry;
  // "Mississauga" alone; "London" is left out of this when the place also names a region ("London, UK").
  const canada = countryFor("Canada", countries);
  if (canada && !namesARegion(place) && partsOf(place).some((part) => CANADIAN_CITIES.has(part))) return canada;
  return namesARegion(place) ? elsewhere : "";
}
