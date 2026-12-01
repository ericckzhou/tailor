import type { DraftEntry, DraftSection, ImportDraft, Quote, SourcePiece, SourceSegment } from "../../api/types";

/** Everything an AI import review needs to survive a reload; kept in sessionStorage only. */
export interface ImportSession {
  tex: string;
  fileName: string;
  replacing: boolean;
  original: ImportDraft;
  draft: ImportDraft;
  token: string;
  excluded: string[];
  accepted: string[];
}

export const SESSION_KEY = "tailor.aiImport";

export function loadSession(): ImportSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<ImportSession>;
    const ok =
      typeof value.tex === "string" &&
      typeof value.fileName === "string" &&
      typeof value.replacing === "boolean" &&
      typeof value.token === "string" &&
      value.original !== null &&
      typeof value.original === "object" &&
      value.draft !== null &&
      typeof value.draft === "object" &&
      Array.isArray(value.excluded) &&
      Array.isArray(value.accepted);
    return ok ? (value as ImportSession) : null;
  } catch {
    return null;
  }
}

export function saveSession(session: ImportSession): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Storage full or blocked: the review still works, it just won't survive a reload.
  }
}

export function clearSession(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Nothing to clear.
  }
}

// ---- code points: the server's offsets count code points, JavaScript strings count UTF-16 units ----

export function codePoints(text: string): string[] {
  return Array.from(text);
}

export function sliceCodePoints(points: string[], start: number, end: number): string {
  return points.slice(start, end).join("");
}

// ---- reading and writing draft values by path ("sections.1.entries.0.lines.2") ----

type Json = unknown;

function child(node: Json, key: string): Json {
  if (node === null || node === undefined) return undefined;
  if (Array.isArray(node)) return node[Number(key)];
  return (node as Record<string, Json>)[key];
}

export function getQuote(draft: ImportDraft, path: string): Quote | null {
  const found = path.split(".").reduce<Json>((node, key) => child(node, key), draft);
  return found && typeof found === "object" && "tex" in (found as object) ? (found as Quote) : null;
}

function setAt(node: Json, keys: string[], value: Json): Json {
  const [first, ...rest] = keys;
  const key = first ?? "";
  if (Array.isArray(node)) {
    const index = Number(key);
    if (rest.length === 0 && value === null) return node.filter((_, i) => i !== index);
    return node.map((item, i) => (i === index ? setAt(item, rest, value) : item));
  }
  const record = (node ?? {}) as Record<string, Json>;
  if (rest.length === 0) return { ...record, [key]: value };
  return { ...record, [key]: setAt(record[key], rest, value) };
}

/** A new draft with the value at ``path`` replaced; ``null`` removes it (and drops it from a list). */
export function setQuote(draft: ImportDraft, path: string, quote: Quote | null): ImportDraft {
  return setAt(draft, path.split("."), quote) as ImportDraft;
}

export function setSectionKind(draft: ImportDraft, index: number, kind: DraftSection["kind"]): ImportDraft {
  const sections = (draft.sections ?? []).map((s, i) => (i === index ? { ...s, kind } : s));
  return { ...draft, sections };
}

export function removeSection(draft: ImportDraft, index: number): ImportDraft {
  return { ...draft, sections: (draft.sections ?? []).filter((_, i) => i !== index) };
}

export function removeEntry(draft: ImportDraft, section: number, entry: number): ImportDraft {
  const sections = (draft.sections ?? []).map((s, i) =>
    i === section ? { ...s, entries: (s.entries ?? []).filter((_, j) => j !== entry) } : s,
  );
  return { ...draft, sections };
}

/** Skills sections list their skills as ``items``; every other kind holds ``lines``. */
export function listField(kind: DraftSection["kind"]): "items" | "lines" {
  return kind === "skills" ? "items" : "lines";
}

export function appendToEntry(draft: ImportDraft, section: number, entry: number, quote: Quote): ImportDraft {
  const sections = (draft.sections ?? []).map((s, i) => {
    if (i !== section) return s;
    const field = listField(s.kind);
    const entries = (s.entries ?? []).map((e, j): DraftEntry => (j === entry ? { ...e, [field]: [...(e[field] ?? []), quote] } : e));
    return { ...s, entries };
  });
  return { ...draft, sections };
}

export function appendEntry(draft: ImportDraft, section: number, title: Quote): ImportDraft {
  const sections = (draft.sections ?? []).map((s, i) =>
    i === section ? { ...s, entries: [...(s.entries ?? []), { title }] } : s,
  );
  return { ...draft, sections };
}

// ---- citing the source ----

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * The pieces a value is copied from: the first piece holding it, else the
 * shortest run of consecutive pieces. Empty when the text is not in the source.
 */
export function citePieces(points: string[], pieces: SourcePiece[], text: string): string[] {
  const wanted = collapse(text);
  if (!wanted) return [];
  const raw = (p: SourcePiece) => collapse(sliceCodePoints(points, p.start, p.end));
  const single = pieces.find((p) => raw(p).includes(wanted));
  if (single) return [single.id];
  for (let length = 2; length <= Math.min(pieces.length, 8); length++) {
    for (let i = 0; i + length <= pieces.length; i++) {
      const run = collapse(sliceCodePoints(points, pieces[i]!.start, pieces[i + length - 1]!.end));
      if (run.includes(wanted)) return pieces.slice(i, i + length).map((p) => p.id);
    }
  }
  return [];
}

/** The source text of a leftover span as a value: its exact LaTeX, without a leading ``\item``. */
export function leftoverQuote(points: string[], segment: SourceSegment): Quote {
  const raw = sliceCodePoints(points, segment.start, segment.end);
  const tex = raw.replace(/^\s*\\item\b\s*/, "").trim();
  return { tex: tex || raw.trim(), src: segment.piece ? [segment.piece] : [] };
}

// ---- labels ----

const FIELD_LABELS: Record<DraftSection["kind"], Record<string, string>> = {
  education: { title: "Degree", organization: "School", lines: "Detail" },
  experience: { title: "Job title", organization: "Company", lines: "Bullet" },
  projects: { title: "Name", organization: "Organization", items: "Technology", lines: "Bullet" },
  skills: { title: "Label", organization: "Organization", items: "Skill" },
  custom: { title: "Heading", organization: "Subheading", lines: "Line" },
};

export function fieldLabel(kind: DraftSection["kind"], field: string): string {
  const special = FIELD_LABELS[kind][field];
  if (special) return special;
  return field.charAt(0).toUpperCase() + field.slice(1);
}

export interface EntryTarget {
  section: number;
  entry: number;
  label: string;
}

function plain(quote: Quote | null | undefined): string {
  return quote ? collapse(quote.tex.replace(/\\[a-zA-Z]+\*?|[{}]/g, " ")) : "";
}

export function sectionLabel(section: DraftSection, index: number): string {
  return plain(section.title) || `${section.kind} section ${index + 1}`;
}

export function entryLabel(entry: DraftEntry, index: number): string {
  return [plain(entry.title), plain(entry.organization)].filter(Boolean).join(", ") || `Entry ${index + 1}`;
}

/** Every entry a leftover line could be added to, labelled "Section › Entry". */
export function entryTargets(draft: ImportDraft): EntryTarget[] {
  return (draft.sections ?? []).flatMap((section, s) =>
    (section.entries ?? []).map((entry, e) => ({
      section: s,
      entry: e,
      label: `${sectionLabel(section, s)} › ${entryLabel(entry, e)}`,
    })),
  );
}

/** "sections.1.entries.0.lines.2" → "Experience › Acme › Bullet 3". */
export function pathLabel(draft: ImportDraft, path: string): string {
  const parts = path.split(".");
  if (parts[0] === "header") {
    if (parts[1] === "links") return `Header › Link ${Number(parts[2]) + 1} ${parts[3] ?? ""}`.trim();
    return `Header › ${fieldLabel("custom", parts[1] ?? "")}`;
  }
  const s = Number(parts[1]);
  const section = draft.sections?.[s];
  if (!section) return path;
  const out = [sectionLabel(section, s)];
  if (parts[2] === "title") return `${out[0]} › Title`;
  if (parts[2] === "entries") {
    const e = Number(parts[3]);
    const entry = section.entries?.[e];
    out.push(entry ? entryLabel(entry, e) : `Entry ${e + 1}`);
    if (parts[4]) {
      const name = fieldLabel(section.kind, parts[4]);
      out.push(parts[5] !== undefined ? `${name} ${Number(parts[5]) + 1}` : name);
    }
  }
  return out.join(" › ");
}
