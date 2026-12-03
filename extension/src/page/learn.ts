/**
 * The answers the user typed or picked themselves, for the popup to offer saving.
 *
 * Only questions no rule knows count (a name or email is already a saved answer of its own), and only
 * ones answered on the page now. An answer already saved word for word is left out; one that differs
 * from the saved answer to the same question names that question, so saving it replaces the old answer.
 */
import { adapterKeys } from "./adapters";
import type { CustomAnswer } from "./answers";
import { classify, customKey, normalize } from "./classify";
import { collectFields, hasAnswer, type FormField } from "./fields";
import { findSections } from "./history";
import { isPlaceholder } from "./options";
import { oneLine } from "./text";
import { shownValue } from "./widgets";

export interface TypedAnswer {
  question: string;
  answer: string;
  /** A paragraph rather than a pick or a few words: often written for one job only. */
  long: boolean;
  /** The saved question this would replace the answer to; "" when it is new. */
  replaces: string;
}

const MAX_QUESTION = 300;
const MAX_ANSWER = 2000;
const LONG_ANSWER = 120;

/** What ``field`` holds now, as the text a saved answer would hold; "" when it holds nothing usable. */
function answerOf(field: FormField): string {
  const el = field.elements[0] as HTMLInputElement;
  switch (field.kind) {
    case "text":
    case "textarea":
      return el.value.trim();
    case "select": {
      const select = el as unknown as HTMLSelectElement;
      return oneLine(select.options[select.selectedIndex]?.textContent);
    }
    case "radio": {
      const index = field.elements.findIndex((r) => (r as HTMLInputElement).checked);
      return index >= 0 ? (field.options[index] ?? "") : "";
    }
    case "choice":
      return field.widget ? shownValue(el, field.widget) : "";
    default:
      return "";
  }
}

/**
 * Every custom question on the page the user has answered, with the answer as it reads now.
 * ``prefix`` must be the one the frame fills with, so fields keep the ids the checklist knows them by.
 */
export function typedAnswers(root: Document | HTMLElement, host: string, saved: CustomAnswer[], prefix = "f"): TypedAnswer[] {
  const known = adapterKeys(root, host);
  const sections = Object.values(findSections(root));
  const questions = saved.map((c) => c.question);
  const found: TypedAnswer[] = [];
  const seen = new Set<string>();
  for (const field of collectFields(root, prefix)) {
    if (!["text", "textarea", "select", "radio", "choice"].includes(field.kind)) continue;
    if (!field.label || !hasAnswer(field)) continue;
    if (field.elements.some((el) => known.has(el)) || sections.some((s) => s.contains(field.elements[0]!))) continue;
    if (classify(field) !== null) continue;
    const answer = answerOf(field).slice(0, MAX_ANSWER);
    const question = field.label.slice(0, MAX_QUESTION);
    if (!answer || isPlaceholder(answer) || seen.has(normalize(question))) continue;
    seen.add(normalize(question));
    const key = customKey(question, questions);
    const match = key ? saved[Number(key.slice("custom:".length))] : undefined;
    if (match && match.answer.trim() === answer) continue;
    found.push({ question, answer, long: field.kind === "textarea" || answer.length > LONG_ANSWER, replaces: match?.question ?? "" });
  }
  return found;
}
