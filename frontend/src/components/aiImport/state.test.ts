import { afterEach, describe, expect, it } from "vitest";
import type { ImportDraft, SourcePiece } from "../../api/types";
import {
  appendEntry,
  appendToEntry,
  citePieces,
  clearSession,
  codePoints,
  getQuote,
  leftoverQuote,
  loadSession,
  pathLabel,
  saveSession,
  SESSION_KEY,
  setQuote,
  sliceCodePoints,
  type ImportSession,
} from "./state";

const q = (tex: string, ...src: string[]) => ({ tex, src });

const draft: ImportDraft = {
  header: { name: q("Jane Doe", "p0") },
  sections: [
    {
      kind: "experience",
      title: q("Experience", "p1"),
      entries: [{ title: q("Engineer", "p2"), organization: q("Acme", "p2"), lines: [q("Built a thing", "p3")] }],
    },
    { kind: "skills", title: q("Skills", "p4"), entries: [{ title: q("Languages", "p5"), items: [q("Go", "p5")] }] },
  ],
};

describe("draft paths", () => {
  it("reads and replaces a value without touching the original", () => {
    expect(getQuote(draft, "sections.0.entries.0.lines.0")?.tex).toBe("Built a thing");
    const next = setQuote(draft, "header.name", q("J. Doe", "p0"));
    expect(getQuote(next, "header.name")?.tex).toBe("J. Doe");
    expect(getQuote(draft, "header.name")?.tex).toBe("Jane Doe");
  });

  it("removes a list item, and sets a scalar to null", () => {
    const fewer = setQuote(draft, "sections.0.entries.0.lines.0", null);
    expect(fewer.sections?.[0]?.entries?.[0]?.lines).toEqual([]);
    const noOrg = setQuote(draft, "sections.0.entries.0.organization", null);
    expect(noOrg.sections?.[0]?.entries?.[0]?.organization).toBeNull();
  });

  it("adds skills as items and everything else as lines", () => {
    const withLine = appendToEntry(draft, 0, 0, q("Shipped", "p6"));
    expect(withLine.sections?.[0]?.entries?.[0]?.lines?.map((l) => l.tex)).toEqual(["Built a thing", "Shipped"]);
    const withSkill = appendToEntry(draft, 1, 0, q("Rust", "p6"));
    expect(withSkill.sections?.[1]?.entries?.[0]?.items?.map((l) => l.tex)).toEqual(["Go", "Rust"]);
    expect(appendEntry(draft, 0, q("Intern", "p7")).sections?.[0]?.entries).toHaveLength(2);
  });

  it("labels paths for people", () => {
    expect(pathLabel(draft, "sections.0.entries.0.lines.0")).toBe("Experience › Engineer, Acme › Bullet 1");
    expect(pathLabel(draft, "sections.1.entries.0.items.0")).toBe("Skills › Languages › Skill 1");
    expect(pathLabel(draft, "header.name")).toBe("Header › Name");
  });
});

describe("citing the source", () => {
  const tex = "\\name{Jane 😀 Doe}\n\\item Built\n  a thing\n";
  const points = codePoints(tex);
  const at = (text: string) => {
    const start = codePoints(tex.slice(0, tex.indexOf(text))).length;
    return { start, end: start + codePoints(text).length };
  };
  const pieces: SourcePiece[] = [
    { id: "p0", ...at("\\name{Jane 😀 Doe}"), kind: "content", visible: "Jane 😀 Doe" },
    { id: "p1", ...at("\\item Built"), kind: "content", visible: "Built" },
    { id: "p2", ...at("a thing"), kind: "content", visible: "a thing" },
  ];

  it("counts code points like the server, so emoji don't shift offsets", () => {
    expect(sliceCodePoints(points, 0, 17)).toBe("\\name{Jane 😀 Doe}");
  });

  it("cites the piece holding the text, or the run of pieces it spans", () => {
    expect(citePieces(points, pieces, "Jane 😀 Doe")).toEqual(["p0"]);
    expect(citePieces(points, pieces, "Built a thing")).toEqual(["p1", "p2"]);
    expect(citePieces(points, pieces, "not here")).toEqual([]);
  });

  it("turns a leftover span into a value without its \\item", () => {
    const segment = { ...at("\\item Built"), status: "leftover" as const, piece: "p1", path: null, id: "left:x", text: "Built" };
    expect(leftoverQuote(points, segment)).toEqual({ tex: "Built", src: ["p1"] });
  });
});

describe("session storage", () => {
  afterEach(() => sessionStorage.clear());
  const session: ImportSession = {
    tex: "x",
    fileName: "cv.tex",
    replacing: false,
    original: draft,
    draft,
    token: "t".repeat(64),
    excluded: [],
    accepted: [],
  };

  it("round-trips and clears", () => {
    saveSession(session);
    expect(loadSession()).toEqual(session);
    clearSession();
    expect(loadSession()).toBeNull();
  });

  it("ignores anything that isn't a session", () => {
    sessionStorage.setItem(SESSION_KEY, "{not json");
    expect(loadSession()).toBeNull();
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ tex: "x" }));
    expect(loadSession()).toBeNull();
  });
});
