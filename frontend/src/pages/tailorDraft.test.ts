import { afterEach, describe, expect, it, vi } from "vitest";
import { DRAFT_KEY, loadDraft, parseDraft, saveDraft, type TailorDraft } from "./tailorDraft";

const draft: TailorDraft = {
  posting: "Requirements: FastAPI",
  maxBullets: "3",
  maxProjects: "",
  fitOnePage: true,
  company: { value: "Acme", typed: false },
  role: { value: "", typed: false },
  pay: { value: "$120,000 – $150,000 / year", typed: false },
  tailored: true,
  gaps: {
    model: "claude-x",
    terms: [
      {
        term: "TDD",
        required: true,
        supported: true,
        reason: "Tests first.",
        evidence: ["b.acme.1"],
        skill: { category_id: "skills.lang", category_label: "Languages", item: "TDD" },
        bullets: [{ bullet_id: "b.acme.1", original: "a", text: "b", ok: true, violations: [], error: null }],
      },
    ],
  },
  ticked: ['["skill","TDD"]'],
  baseSkills: { "skills.lang": ["Python"] },
  bulletEdits: { "b.acme.2": "Ran it." },
  skillEdits: {},
  wordings: { "b.acme.3": "v2" },
  skillLabels: { "skills.lang": "Languages" },
  places: { "b.acme.1": "Acme, bullet 1" },
};

afterEach(() => vi.restoreAllMocks());

describe("tailor draft", () => {
  it("saves and loads the work in progress", () => {
    saveDraft(draft);
    expect(loadDraft()).toEqual(draft);
  });

  it("forgets the draft when the posting is empty", () => {
    saveDraft(draft);
    saveDraft({ ...draft, posting: "  " });
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(loadDraft()).toBeNull();
  });

  it("ignores anything that isn't a draft it understands", () => {
    localStorage.setItem(DRAFT_KEY, "{not json");
    expect(loadDraft()).toBeNull();
    expect(parseDraft(null)).toBeNull();
    expect(parseDraft({ ...draft, ticked: [1] })).toBeNull();
    expect(parseDraft({ ...draft, company: "Acme" })).toBeNull();
    expect(parseDraft({ ...draft, gaps: { model: "x", terms: [{ term: "TDD" }] } })).toBeNull();
    const { places: _places, ...missing } = draft;
    expect(parseDraft(missing)).toBeNull();
    expect(parseDraft({ ...draft, gaps: null })).toEqual({ ...draft, gaps: null });
    expect(parseDraft({ ...draft, pay: "$1" })).toBeNull();
    expect(parseDraft({ ...draft, jobUrl: 1 })).toBeNull();
    expect(parseDraft({ ...draft, jobUrl: "https://jobs.example/1" })).toEqual({ ...draft, jobUrl: "https://jobs.example/1" });
  });

  it("keeps the cover letter, with edited paragraphs not yet checked", () => {
    const letter = {
      model: "claude-x",
      include: true,
      letter: { greeting: "Dear team,", paragraphs: [{ text: "Hi.", evidence: ["b.acme.1"] }, { text: "Bye.", evidence: [] }], closing: "Best," },
      checks: [{ ok: true, violations: [], unknown_evidence: [] }, null],
    };
    saveDraft({ ...draft, letter });
    expect(loadDraft()?.letter).toEqual(letter);
    expect(parseDraft({ ...draft, letter: null })).toEqual({ ...draft, letter: null });
    expect(parseDraft({ ...draft, letter: { ...letter, letter: { greeting: "Hi" } } })).toBeNull();
    expect(parseDraft({ ...draft, letter: { ...letter, checks: [{ ok: "yes" }] } })).toBeNull();
  });

  it("loads drafts saved before pay was kept", () => {
    const { pay: _pay, ...older } = draft;
    expect(parseDraft(older)).toEqual(older);
  });

  it("carries on when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(() => saveDraft(draft)).not.toThrow();
    expect(loadDraft()).toBeNull();
  });
});
