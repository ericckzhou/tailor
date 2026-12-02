/** Pick the option of a select or radio group that says the same as a saved answer. */
import { normalize } from "./classify";
import { pickByNegation, pickDate, pickNumber, pickPlace } from "./matchers";
import { otherNames } from "./places";

const PLACEHOLDER = /^(select|choose|please select|pick)\b|^-+$|^$/;
// Ways forms say "I'd rather not answer".
const DECLINE = /decline|don ?t wish|do not wish|prefer not|not to (answer|say|disclose)|rather not|choose not/;

function wordsOf(text: string): string[] {
  return normalize(text).split(" ").filter(Boolean);
}

/** True for "Select…", "--" and blank options, which only ask the user to choose. */
export function isPlaceholder(option: string): boolean {
  return PLACEHOLDER.test(normalize(option));
}

/**
 * The index of the option meaning ``answer``, or -1.
 *
 * An exact match wins; "Yes"/"No" match options that start with them ("Yes, I am authorized");
 * "decline to answer" matches any way of declining; otherwise the option must contain every word
 * of the answer as whole words ("Male" never picks "Female"), and the shortest such option wins.
 * A place's other names count too: "ON" picks "Ontario". Numbers pick the range holding them
 * ("3.05" picks "3.0 - 3.49"), dates the same month, season or year, and "No" the one option saying not.
 */
export function pickOption(options: string[], answer: string): number {
  const others = otherNames(answer);
  const exact = [answer, ...others].map((name) => normalize(name));
  const exactIndex = options.findIndex((option) => !isPlaceholder(option) && exact.includes(normalize(option)));
  if (exactIndex >= 0) return exactIndex;
  // A number among numbers is settled by their ranges alone: word matching would read "3.0" in "3.6 - 4.0".
  const number = pickNumber(options, answer);
  if (number !== null) return number;
  for (const special of [pickDate, pickPlace]) {
    const index = special(options, answer);
    if (index !== null && index >= 0) return index;
  }
  for (const name of [answer, ...others]) {
    const index = pickLoosely(options, name);
    if (index >= 0) return index;
  }
  return -1;
}

function pickLoosely(options: string[], answer: string): number {
  const wanted = normalize(answer);
  if (!wanted) return -1;
  const usable = options.map((option, index) => ({ index, text: normalize(option) })).filter((o) => !isPlaceholder(o.text));

  const exact = usable.find((o) => o.text === wanted);
  if (exact) return exact.index;

  if (wanted === "yes" || wanted === "no") {
    const lead = usable.find((o) => o.text.split(" ")[0] === wanted);
    return lead ? lead.index : pickByNegation(options, wanted, (text) => DECLINE.test(text) || isPlaceholder(text));
  }

  if (DECLINE.test(wanted)) {
    const decline = usable.find((o) => DECLINE.test(o.text));
    if (decline) return decline.index;
  }

  const needed = wordsOf(answer);
  const containing = usable
    .filter((o) => {
      const have = new Set(o.text.split(" "));
      return needed.every((w) => have.has(w));
    })
    .sort((a, b) => a.text.length - b.text.length);
  if (containing[0]) return containing[0].index;

  // The answer may be the longer one: "Toronto, Ontario, Canada" for an option "Canada".
  const answerWords = new Set(needed);
  const inside = usable
    .filter((o) => o.text.length >= 2 && o.text.split(" ").every((w) => answerWords.has(w)))
    .sort((a, b) => b.text.length - a.text.length);
  return inside[0]?.index ?? -1;
}
