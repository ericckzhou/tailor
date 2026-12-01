import { describe, expect, it } from "vitest";
import type { Entry, LeftOut } from "../api/types";
import {
  arrangeEntries,
  isEmptyArrangement,
  leaveOut,
  leftOutNow,
  moveItem,
  moveTo,
  NO_ARRANGEMENT,
  putBack,
} from "./arrange";

type B = { id: string; text: string };
const bullet = (id: string): B => ({ id, text: `Text of ${id}` });

const entries: Entry<B>[] = [
  { id: "exp.a", kind: "experience", title: "Engineer", org: "A", bullets: [bullet("b.a.1"), bullet("b.a.2"), bullet("b.a.3")] },
  { id: "proj.x", kind: "project", title: "X", org: null, bullets: [bullet("b.x.1")] },
  { id: "proj.y", kind: "project", title: "Y", org: null, bullets: [bullet("b.y.1"), bullet("b.y.2")] },
];

const ids = (list: { id: string }[]) => list.map((i) => i.id);

describe("moveTo", () => {
  it("moves one item and leaves the input alone", () => {
    const items = ["a", "b", "c"];
    expect(moveTo(items, 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveTo(items, 2, 0)).toEqual(["c", "a", "b"]);
    expect(items).toEqual(["a", "b", "c"]);
  });

  it("ignores moves out of range", () => {
    expect(moveTo(["a", "b"], 0, 2)).toEqual(["a", "b"]);
    expect(moveTo(["a", "b"], -1, 0)).toEqual(["a", "b"]);
  });
});

describe("moveItem", () => {
  it("records the whole new project order", () => {
    const next = moveItem(NO_ARRANGEMENT, entries, { kind: "projects" }, 1, 0);
    expect(next.projects).toEqual(["proj.y", "proj.x"]);
    expect(NO_ARRANGEMENT.projects).toEqual([]);
  });

  it("records the whole new bullet order of one entry", () => {
    const next = moveItem(NO_ARRANGEMENT, entries, { kind: "bullets", entryId: "exp.a" }, 2, 0);
    expect(next.bullets).toEqual({ "exp.a": ["b.a.3", "b.a.1", "b.a.2"] });
  });

  it("ignores an entry that isn't on the page", () => {
    expect(moveItem(NO_ARRANGEMENT, entries, { kind: "bullets", entryId: "gone" }, 0, 1)).toBe(NO_ARRANGEMENT);
  });
});

describe("leaving out and putting back", () => {
  it("are opposites, and an id is never both", () => {
    const out = leaveOut(NO_ARRANGEMENT, "b.a.2");
    expect(out).toMatchObject({ hidden: ["b.a.2"], kept: [] });
    const back = putBack(out, "b.a.2");
    expect(back).toMatchObject({ hidden: [], kept: ["b.a.2"] });
    expect(leaveOut(back, "b.a.2")).toMatchObject({ hidden: ["b.a.2"], kept: [] });
  });

  it("don't list an id twice", () => {
    expect(leaveOut(leaveOut(NO_ARRANGEMENT, "x"), "x").hidden).toEqual(["x"]);
  });

  it("count as an arrangement", () => {
    expect(isEmptyArrangement(NO_ARRANGEMENT)).toBe(true);
    expect(isEmptyArrangement(leaveOut(NO_ARRANGEMENT, "x"))).toBe(false);
  });
});

describe("arrangeEntries", () => {
  it("shows the user's order and leaves out what they hid", () => {
    const arrangement = {
      projects: ["proj.y"],
      bullets: { "exp.a": ["b.a.3"] },
      hidden: ["b.a.2", "b.y.1"],
      kept: [],
    };
    const shown = arrangeEntries(entries, arrangement);
    expect(ids(shown)).toEqual(["exp.a", "proj.y", "proj.x"]);
    expect(ids(shown[0]!.bullets)).toEqual(["b.a.3", "b.a.1"]);
    expect(ids(shown[1]!.bullets)).toEqual(["b.y.2"]);
  });

  it("keeps experience before projects and in its own order", () => {
    const shown = arrangeEntries(entries, { ...NO_ARRANGEMENT, projects: ["exp.a"] });
    expect(ids(shown)).toEqual(["exp.a", "proj.x", "proj.y"]);
  });
});

describe("leftOutNow", () => {
  const limit: LeftOut = { id: "proj.z", kind: "project", entry_id: null, title: "Z", reason: "limit" };

  it("lists what was just left out, before the server does", () => {
    const items = leftOutNow([limit], leaveOut(leaveOut(NO_ARRANGEMENT, "b.a.2"), "proj.x"), entries);
    expect(items).toEqual([
      limit,
      { id: "b.a.2", kind: "bullet", entry_id: "exp.a", title: "Text of b.a.2", reason: "hidden" },
      { id: "proj.x", kind: "project", entry_id: null, title: "X", reason: "hidden" },
    ]);
  });

  it("drops what was just put back", () => {
    expect(leftOutNow([limit], putBack(NO_ARRANGEMENT, "proj.z"), entries)).toEqual([]);
  });
});
