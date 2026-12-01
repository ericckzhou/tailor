/**
 * The user's own arrangement of a tailored resume: pure, immutable helpers.
 * The server applies the arrangement; these keep the page in step while it rebuilds.
 */
import type { Arrangement, Entry, LeftOut } from "../api/types";

export const NO_ARRANGEMENT: Arrangement = { projects: [], bullets: {}, hidden: [], kept: [] };

export function isEmptyArrangement(a: Arrangement): boolean {
  return a.projects.length === 0 && Object.keys(a.bullets).length === 0 && a.hidden.length === 0 && a.kept.length === 0;
}

/** ``items`` with the one at ``from`` moved to ``to``; the same array when nothing moves. */
export function moveTo<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= items.length || to < 0 || to >= items.length) return [...items];
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** The list a drag belongs to: the projects, or one entry's bullets. */
export type Group = { kind: "projects" } | { kind: "bullets"; entryId: string };

export const groupKey = (group: Group): string => (group.kind === "projects" ? "projects" : `bullets:${group.entryId}`);

/** Move an item within ``group``, as the page shows it now, and record the whole new order. */
export function moveItem<B extends { id: string }>(
  arrangement: Arrangement,
  entries: readonly Entry<B>[],
  group: Group,
  from: number,
  to: number,
): Arrangement {
  if (group.kind === "projects") {
    const ids = entries.filter((e) => e.kind === "project").map((e) => e.id);
    return { ...arrangement, projects: moveTo(ids, from, to) };
  }
  const entry = entries.find((e) => e.id === group.entryId);
  if (!entry) return arrangement;
  const ids = moveTo(
    entry.bullets.map((b) => b.id),
    from,
    to,
  );
  return { ...arrangement, bullets: { ...arrangement.bullets, [group.entryId]: ids } };
}

const without = (ids: readonly string[], id: string) => ids.filter((x) => x !== id);

/** Leave an entry or bullet off this resume. */
export function leaveOut(arrangement: Arrangement, id: string): Arrangement {
  return { ...arrangement, hidden: [...without(arrangement.hidden, id), id], kept: without(arrangement.kept, id) };
}

/** Put an entry or bullet back on this resume and keep it there over the limits. */
export function putBack(arrangement: Arrangement, id: string): Arrangement {
  return { ...arrangement, hidden: without(arrangement.hidden, id), kept: [...without(arrangement.kept, id), id] };
}

const position = (order: readonly string[] | undefined) => {
  const at = new Map((order ?? []).map((id, index) => [id, index]));
  return (id: string) => at.get(id) ?? at.size;
};

/** Stable sort of ``items`` by the user's ``order``; unplaced items keep their place after the placed ones. */
function byOrder<T extends { id: string }>(items: readonly T[], order: readonly string[] | undefined): T[] {
  const rank = position(order);
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item.id) - rank(b.item.id) || a.index - b.index)
    .map(({ item }) => item);
}

/**
 * ``entries`` as the arrangement would show them: hidden ones out, projects and bullets in the user's order.
 * Used to show a move at once, before the server's rebuild arrives with the same result.
 */
export function arrangeEntries<B extends { id: string }>(entries: readonly Entry<B>[], arrangement: Arrangement): Entry<B>[] {
  const hidden = new Set(arrangement.hidden);
  const shown = entries
    .filter((e) => !hidden.has(e.id))
    .map((e) => ({ ...e, bullets: byOrder(e.bullets.filter((b) => !hidden.has(b.id)), arrangement.bullets[e.id]) }));
  const experience = shown.filter((e) => e.kind === "experience");
  const projects = byOrder(
    shown.filter((e) => e.kind === "project"),
    arrangement.projects,
  );
  return [...experience, ...projects];
}

/** True when the user placed ``id`` themselves, by a move or by putting it back. */
export function isArranged(arrangement: Arrangement, id: string, entryId: string | null): boolean {
  if (arrangement.kept.includes(id)) return true;
  return entryId === null ? arrangement.projects.includes(id) : (arrangement.bullets[entryId] ?? []).includes(id);
}

/** What isn't on the page, as the server last said, with the user's latest choices applied. */
export function leftOutNow(
  leftOut: readonly LeftOut[],
  arrangement: Arrangement,
  entries: readonly Entry<{ id: string; text: string }>[],
): LeftOut[] {
  const kept = new Set(arrangement.kept);
  const hidden = new Set(arrangement.hidden);
  // Left out since the last rebuild: listed at once, before the server's list catches up.
  const fresh: LeftOut[] = entries.flatMap((entry): LeftOut[] =>
    hidden.has(entry.id)
      ? [{ id: entry.id, kind: entry.kind, entry_id: null, title: entry.title, reason: "hidden" }]
      : entry.bullets
          .filter((b) => hidden.has(b.id))
          .map((b) => ({ id: b.id, kind: "bullet", entry_id: entry.id, title: b.text, reason: "hidden" })),
  );
  return [...leftOut.filter((i) => !kept.has(i.id)), ...fresh];
}
