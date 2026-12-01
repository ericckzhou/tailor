/**
 * The AI's proposals for a posting's missing terms, as ticked by the user, turned into one-off
 * edits of this resume: skill lines added to their category, and bullet tweaks used as rewordings
 * that may name their term. The user's own edits always win.
 */
import type { AddedTerms, BulletTweak, ResumeEdits, Rewordings, SkillEdits, TermFill, WordingChoices } from "../api/types";

export const skillKey = (term: string) => JSON.stringify(["skill", term]);
export const bulletKey = (term: string, bulletId: string) => JSON.stringify(["bullet", term, bulletId]);

/** Tick or untick one proposal; a bullet keeps at most one ticked tweak. */
export function tickFill(fills: readonly TermFill[], ticked: ReadonlySet<string>, key: string, on: boolean): Set<string> {
  const next = new Set(ticked);
  if (!on) {
    next.delete(key);
    return next;
  }
  const [kind, , bulletId] = JSON.parse(key) as string[];
  if (kind === "bullet" && bulletId !== undefined) {
    for (const fill of fills) next.delete(bulletKey(fill.term, bulletId));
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
  for (const fill of fills ?? []) {
    if (!fill.skill || !ticked.has(skillKey(fill.term))) continue;
    const set = items.get(fill.skill.category_id) ?? new Set<string>();
    set.add(fill.skill.item);
    items.set(fill.skill.category_id, set);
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
