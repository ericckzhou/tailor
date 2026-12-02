/** Short and long names of the same place, so "ON" picks "Ontario" and "USA" picks "United States of America". */
import { normalize } from "./classify";

const NAMES: [string, ...string[]][] = [
  // Canadian provinces and territories
  ["ab", "alberta"], ["bc", "british columbia"], ["mb", "manitoba"], ["nb", "new brunswick"],
  ["nl", "newfoundland and labrador", "newfoundland"], ["ns", "nova scotia"], ["nt", "northwest territories"],
  ["nu", "nunavut"], ["on", "ontario"], ["pe", "prince edward island"], ["qc", "quebec"], ["sk", "saskatchewan"],
  ["yt", "yukon"],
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
  // Countries forms spell more than one way
  ["usa", "united states of america", "united states", "us"],
  ["uk", "united kingdom", "great britain", "gb"],
  ["uae", "united arab emirates"],
]; // prettier-ignore

const BY_NAME = new Map<string, string[]>();
for (const names of NAMES) {
  for (const name of names) BY_NAME.set(name, names.filter((other) => other !== name));
}

/** The other names of the place ``text`` names; empty when it isn't one of them. */
export function otherNames(text: string): string[] {
  return BY_NAME.get(normalize(text)) ?? [];
}
