/** Word-level differences between two wordings in profile markup (**bold** only). */

export type DiffKind = "same" | "added" | "removed";

export interface DiffPart {
  kind: DiffKind;
  /** One or more words, joined by single spaces. */
  text: string;
  bold: boolean;
}

interface Word {
  text: string;
  bold: boolean;
}

/** The words of ``text``, each marked bold when it sits between a pair of ``**``. */
function words(text: string): Word[] {
  const segments = text.split("**");
  const balanced = segments.length % 2 === 1;
  return segments.flatMap((segment, index) => {
    const bold = index % 2 === 1 && (balanced || index < segments.length - 1);
    const shown = !bold && index > 0 && !balanced && index === segments.length - 1 ? `**${segment}` : segment;
    return shown.split(/\s+/).filter(Boolean).map((w) => ({ text: w, bold }));
  });
}

/** Neighbouring words of the same kind and boldness, merged into runs. */
function runs(items: { kind: DiffKind; word: Word }[]): DiffPart[] {
  const parts: DiffPart[] = [];
  for (const { kind, word } of items) {
    const last = parts.at(-1);
    if (last && last.kind === kind && last.bold === word.bold) last.text += ` ${word.text}`;
    else parts.push({ kind, text: word.text, bold: word.bold });
  }
  return parts;
}

/**
 * What changed from ``before`` to ``after``, word by word (longest common subsequence).
 * In each changed stretch the removed words come before the words that replace them.
 * Bold alone doesn't count as a change; unchanged words take ``after``'s boldness.
 */
export function diffWords(before: string, after: string): DiffPart[] {
  const a = words(before);
  const b = words(after);
  // lcs(i, j): length of the longest common subsequence of a[i..] and b[j..], in a flat table.
  const width = b.length + 1;
  const table = new Array<number>((a.length + 1) * width).fill(0);
  const lcs = (i: number, j: number) => table[i * width + j] ?? 0;
  const same = (i: number, j: number) => a[i]?.text === b[j]?.text;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = same(i, j) ? lcs(i + 1, j + 1) + 1 : Math.max(lcs(i + 1, j), lcs(i, j + 1));
    }
  }
  const items: { kind: DiffKind; word: Word }[] = [];
  let removed: Word[] = [];
  let added: Word[] = [];
  const flush = () => {
    items.push(...removed.map((word) => ({ kind: "removed" as const, word })));
    items.push(...added.map((word) => ({ kind: "added" as const, word })));
    removed = [];
    added = [];
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const before = a[i];
    const after = b[j];
    if (before && after && before.text === after.text) {
      flush();
      items.push({ kind: "same", word: after });
      i++;
      j++;
    } else if (before && (!after || lcs(i + 1, j) >= lcs(i, j + 1))) {
      removed.push(before);
      i++;
    } else if (after) {
      added.push(after);
      j++;
    }
  }
  flush();
  return runs(items);
}

/** The share of words, across both wordings, that were added or removed: 0 is identical, 1 shares nothing. */
export function changedShare(parts: DiffPart[]): number {
  let changed = 0;
  let total = 0;
  for (const part of parts) {
    const count = part.text.split(" ").length;
    total += part.kind === "same" ? 2 * count : count;
    if (part.kind !== "same") changed += count;
  }
  return total === 0 ? 0 : changed / total;
}
