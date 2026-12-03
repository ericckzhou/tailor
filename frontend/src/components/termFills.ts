/**
 * The AI's proposals for a posting's missing terms, as ticked by the user, turned into one-off
 * edits of this resume: skill lines added to their category, and bullet tweaks used as rewordings
 * that may name their term. The user's own edits always win.
 */
import type { AddedTerms, BulletTweak, ResumeEdits, Rewordings, SkillEdits, TermFill, WordingChoices } from "../api/types";

export const skillKey = (term: string) => JSON.stringify(["skill", term]);
export const bulletKey = (term: string, bulletId: string) => JSON.stringify(["bullet", term, bulletId]);
/** The user's own claim to a term the AI found no proposal for, listed under ``categoryId``. */
export const ownKey = (term: string, categoryId: string) => JSON.stringify(["own", term, categoryId]);

/** Whether the user may add ``fill``'s term themselves: the AI proposed no skill line for it. */
export const canOwn = (fill: TermFill) => !fill.supported || !fill.skill;

/** The category the user listed ``term`` under themselves, if they did. */
export function ownCategory(ticked: ReadonlySet<string>, term: string): string | null {
  for (const key of ticked) {
    const [kind, keyTerm, categoryId] = JSON.parse(key) as string[];
    if (kind === "own" && keyTerm === term && categoryId !== undefined) return categoryId;
  }
  return null;
}

/** Tick or untick one proposal; a bullet keeps at most one ticked tweak, a term one category of its own. */
export function tickFill(fills: readonly TermFill[], ticked: ReadonlySet<string>, key: string, on: boolean): Set<string> {
  const next = new Set(ticked);
  if (!on) {
    next.delete(key);
    return next;
  }
  const [kind, term, id] = JSON.parse(key) as string[];
  if (kind === "bullet" && id !== undefined) {
    for (const fill of fills) next.delete(bulletKey(fill.term, id));
  }
  if (kind === "own" && term !== undefined) {
    const old = ownCategory(next, term);
    if (old !== null) next.delete(ownKey(term, old));
  }
  next.add(key);
  return next;
}

/** The ticked tweak shown for ``bulletId``, if any. */
export function tweakOn(
  fills: readonly TermFill[] | null,
  ticked: ReadonlySet<string>,
  bulletId: string,
): { term: string; tweak: BulletTweak } | null {
  for (const fill of fills ?? []) {
    const tweak = fill.bullets.find((b) => b.bullet_id === bulletId && b.ok);
    if (tweak && ticked.has(bulletKey(fill.term, bulletId))) return { term: fill.term, tweak };
  }
  return null;
}

/** Skill category id -> the skill lines ticked for it. */
export function fillItems(fills: readonly TermFill[] | null, ticked: ReadonlySet<string>): Map<string, Set<string>> {
  const items = new Map<string, Set<string>>();
  const add = (categoryId: string, item: string) => items.set(categoryId, (items.get(categoryId) ?? new Set<string>()).add(item));
  for (const fill of fills ?? []) {
    if (fill.skill && fill.supported && ticked.has(skillKey(fill.term))) add(fill.skill.category_id, fill.skill.item);
    const own = canOwn(fill) ? ownCategory(ticked, fill.term) : null;
    if (own !== null) add(own, fill.skill?.item ?? fill.term);
  }
  return items;
}

/**
 * Everything this resume uses on top of the profile. ``baseSkills`` are each category's items on the
 * page before any proposal was ticked; ticked skill lines go after the user's list for the category,
 * or after those items when the user hasn't edited it.
 */
export function combineEdits(
  fills: readonly TermFill[] | null,
  ticked: ReadonlySet<string>,
  baseSkills: Readonly<Record<string, string[]>>,
  bulletEdits: Rewordings,
  skillEdits: SkillEdits,
  wordings: WordingChoices = {},
): ResumeEdits {
  const rewordings: Rewordings = {};
  const terms: AddedTerms = {};
  for (const fill of fills ?? []) {
    for (const tweak of fill.bullets) {
      if (!tweak.ok || !ticked.has(bulletKey(fill.term, tweak.bullet_id))) continue;
      rewordings[tweak.bullet_id] = tweak.text;
      terms[tweak.bullet_id] = [fill.term];
    }
  }
  const skills: SkillEdits = { ...skillEdits };
  for (const [categoryId, items] of fillItems(fills, ticked)) {
    const base = skillEdits[categoryId] ?? baseSkills[categoryId] ?? [];
    skills[categoryId] = [...new Set([...base, ...items])];
  }
  return { rewordings: { ...rewordings, ...bulletEdits }, skills, wordings, terms };
}
