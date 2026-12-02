/**
 * The race / ethnicity option for a saved answer, when the form words its categories differently.
 *
 * Canadian forms split Asia into regions ("East Asian", "South Asian"); US EEO forms say only
 * "Asian". An answer the form lacks falls back to its broader category, never to a neighbouring one,
 * and an answer with no clear broader category stays unmatched for the user to pick.
 */
import { normalize } from "./classify";
import { isPlaceholder, pickOption } from "./options";
import type { Picker } from "./widgets";

// A people named in the answer, and the region a form that splits Asia up calls it.
const PEOPLES: [said: RegExp, region: string][] = [
  [/\b(chinese|japanese|korean|taiwanese|mongolian|hong kong\w*)\b/, "East Asian"],
  [/\b(pakistani|bangladeshi|sri lankan|nepali|nepalese|bhutanese|punjabi|tamil)\b|^((east|south) )?indian$/, "South Asian"],
  [/\b(filipin[oa]|vietnamese|thai|indonesian|malaysian|cambodian|laotian|burmese|singaporean)\b/, "Southeast Asian"],
];

// What an answer says, and the word the broader category's option carries.
const BROADER: [said: RegExp, word: string][] = [
  [/\basian\b/, "asian"],
  [/\b(white|european|caucasian)\b/, "white"],
  [/\b(black|african|caribbean)\b/, "black"],
  [/\b(hispanic|latin[aox]?|latinx|latin american)\b/, "hispanic"],
  [/\b(pacific islander|hawaiian|polynesian)\b/, "pacific"],
];

// Phrases in an option that only an answer saying the same thing should pick.
const NARROW = [/\b(east|south|southeast|west|central) asian\b/, /\bamerican indian\b/];

/** Whether ``option`` names a narrower or different group than ``said`` does ("South Asian" for "Asian"). */
function clashes(option: string, said: string): boolean {
  return NARROW.some((pattern) => {
    const phrase = option.match(pattern)?.[0];
    return !!phrase && !said.includes(phrase);
  });
}

function checked(options: string[], index: number, said: string): number {
  return index >= 0 && !clashes(normalize(options[index]!), said) ? index : -1;
}

/** The shortest option carrying ``word``, not negated ("Not Hispanic") and not a narrower group. */
function broadOption(options: string[], word: string, said: string): number {
  const fits = options
    .map((text, index) => ({ index, text: normalize(text) }))
    .filter(
      (o) =>
        !isPlaceholder(o.text) &&
        o.text.split(" ").includes(word) &&
        !o.text.includes(`not ${word}`) &&
        !clashes(o.text, said),
    )
    .sort((a, b) => a.text.length - b.text.length);
  return fits[0]?.index ?? -1;
}

export const pickRace: Picker = (options, answer) => {
  const said = normalize(answer);
  const direct = checked(options, pickOption(options, answer), said);
  if (direct >= 0) return direct;
  const region = PEOPLES.find(([pattern]) => pattern.test(said))?.[1];
  if (region) {
    const index = checked(options, pickOption(options, region), normalize(region));
    if (index >= 0) return index;
  }
  const word = BROADER.find(([pattern]) => pattern.test(region ? normalize(region) : said))?.[1];
  return word ? broadOption(options, word, said) : -1;
};
