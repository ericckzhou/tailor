import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Settings } from "../src/api";
import { clearDrafts, draft, fillDraft, keepDraft, loadDrafts, pageKey, STALE_MS, startState, unstarDraft, withDrafts } from "../src/drafting";
import type { TabReport } from "../src/messages";
import type { LeftField } from "../src/page/fill";
import { isScreeningQuestion, problems } from "../src/page/screening";

type Left = TabReport["left"][number];

function field(label: string, change: Partial<LeftField> = {}): Left {
  return { id: `f_${label.length}`, label, kind: "textarea", options: [], required: false, reason: "unknown", maxLength: null, frameId: 0, ...change };
}

describe("isScreeningQuestion", () => {
  it("takes unknown text areas and text boxes that ask a question", () => {
    expect(isScreeningQuestion(field("Why do you want to work at Initech?"))).toBe(true);
    expect(isScreeningQuestion(field("Anything else we should know", { kind: "textarea" }))).toBe(true);
    expect(isScreeningQuestion(field("What's your favourite data structure?", { kind: "text" }))).toBe(true);
    expect(isScreeningQuestion(field("Describe a hard bug you fixed", { kind: "text" }))).toBe(true);
  });

  it("leaves short labels, plain inputs, choices and personal questions alone", () => {
    expect(isScreeningQuestion(field("Notes"))).toBe(false);
    expect(isScreeningQuestion(field("Middle name or initial", { kind: "text" }))).toBe(false);
    expect(isScreeningQuestion(field("Which office would you prefer?", { kind: "select" }))).toBe(false);
    expect(isScreeningQuestion(field("What are your salary expectations?"))).toBe(false);
    expect(isScreeningQuestion(field("Will you require visa sponsorship?"))).toBe(false);
    expect(isScreeningQuestion(field("When can you start?", { kind: "text" }))).toBe(false);
    expect(isScreeningQuestion(field("Are you legally eligible to work in Canada?", { kind: "text" }))).toBe(false);
    expect(isScreeningQuestion(field("Describe a high availability system you built"))).toBe(true);
    expect(isScreeningQuestion(field("Why do you want to work here?", { reason: "no_answer" }))).toBe(false);
  });
});

describe("draft state", () => {
  const job = { applicationId: null, company: "Initech", role: "Dev" };

  it("starts with one empty item per question and drops the hash from the page", () => {
    const state = startState("https://x.io/apply#step2", [field("Why do you want to work here?", { id: "a", maxLength: 500 }), field("Phone")], job);
    expect(state.url).toBe("https://x.io/apply");
    expect(state.items.map((i) => [i.id, i.maxLength, i.text])).toEqual([["a", 500, ""]]);
    expect(pageKey("https://x.io/apply#other")).toBe(state.url);
  });

  it("puts the server's drafts in place and keeps skipped ones empty", () => {
    const state = startState("https://x.io", [field("Why do you want to work here?", { id: "a" }), field("Tell us about a project you led", { id: "b" })], job);
    const failing = { ok: false, violations: [{ kind: "metric", value: "80%", message: "states '80%', which is not a recorded number" }], unknown_evidence: ["b.x.1"] };
    const done = withDrafts(state, [{ id: "a", text: "Billing.", evidence: ["b.acme.1"], reason: "", check: failing }], true);
    expect(done.status).toBe("done");
    expect(done.usedPosting).toBe(true);
    expect(done.items[0]).toMatchObject({ text: "Billing.", evidence: ["b.acme.1"] });
    expect(done.items[1]?.text).toBe("");
    expect(problems(failing)).toEqual(["states '80%', which is not a recorded number", "cites b.x.1, which isn't in your profile"]);
  });
});

describe("drafting in the background", () => {
  const settings: Settings = { base: "http://127.0.0.1:8417", token: "tlr_x" };
  let store: Record<string, unknown>;
  const fetchMock = vi.fn();

  beforeEach(() => {
    store = {};
    const session = {
      get: async (key: string) => ({ [key]: store[key] }),
      set: async (items: Record<string, unknown>) => void Object.assign(store, items),
      remove: async (key: string) => void delete store[key],
    };
    vi.stubGlobal("chrome", {
      storage: { session },
      tabs: { get: async () => ({ url: "https://boards.greenhouse.io/initech/jobs/1#app" }) },
      runtime: { getPlatformInfo: async () => ({}) },
    });
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const reply = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
  const sent = (call: number) => JSON.parse(fetchMock.mock.calls[call]?.[1]?.body as string);

  const fields = [field("Why do you want to work here?", { id: "a", maxLength: 300 }), field("Tell us about a project", { id: "b", kind: "text" })];

  async function drafted() {
    fetchMock.mockReturnValueOnce(
      reply({
        used_posting: true,
        drafts: [
          { id: "a", text: "I like billing.", evidence: ["b.acme.1"], reason: "", check: { ok: true, violations: [], unknown_evidence: [] } },
          { id: "b", text: "", evidence: [], reason: "Pick one yourself.", check: { ok: true, violations: [], unknown_evidence: [] } },
        ],
      }),
    );
    const posting = { url: null, title: "Backend Developer", company: "Initech", text: "We build billing." };
    return draft(settings, 7, fields, { applicationId: null, company: "", role: "" }, async () => posting);
  }

  it("sends the questions with the page's posting and keeps the result for the popup", async () => {
    const state = await drafted();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://127.0.0.1:8417/api/ext/draft-answers");
    expect(sent(0)).toEqual({
      application_id: null,
      company: "Initech",
      role: "Backend Developer",
      posting: "We build billing.",
      page_url: "https://boards.greenhouse.io/initech/jobs/1",
      questions: [
        { id: "a", question: "Why do you want to work here?", kind: "textarea", max_chars: 300 },
        { id: "b", question: "Tell us about a project", kind: "text", max_chars: null },
      ],
    });
    expect(state.items.map((i) => i.text)).toEqual(["I like billing.", ""]);
    expect(await loadDrafts(7)).toEqual(state);
  });

  it("keeps the error when the AI fails", async () => {
    fetchMock.mockReturnValueOnce(reply({ detail: "the AI took too long to answer" }, 504));
    await expect(draft(settings, 7, fields, { applicationId: "app-1", company: "", role: "" }, async () => Promise.reject(new Error("no posting")))).rejects.toThrow("took too long");
    expect(await loadDrafts(7)).toMatchObject({ status: "error", error: "the AI took too long to answer", applicationId: "app-1" });
  });

  it("keeps an answer in the bank and refuses an empty one", async () => {
    await drafted();
    fetchMock.mockReturnValueOnce(reply({ replaced: false, count: 1 }));
    const state = await keepDraft(settings, 7, "a", "  Billing is fun.  ");
    expect(sent(1)).toEqual({ question: "Why do you want to work here?", answer: "Billing is fun." });
    expect(state.items[0]?.kept).toBe(true);
    await expect(keepDraft(settings, 7, "b", "   ")).rejects.toThrow("Write an answer");
  });

  const PASSED = { ok: true, violations: [], unknown_evidence: [] };

  async function starred() {
    fetchMock.mockReturnValueOnce(
      reply({
        used_posting: true,
        drafts: [{ id: "a", text: "Billing is fun.", evidence: [], reason: "", saved_question: "Why us?", check: PASSED }],
      }),
    );
    return draft(settings, 7, fields, { applicationId: null, company: "", role: "" }, async () => Promise.reject(new Error("none")));
  }

  it("puts drafts that pass straight into the form, and leaves the rest", async () => {
    fetchMock.mockReturnValueOnce(
      reply({
        used_posting: true,
        drafts: [
          { id: "a", text: "I like billing.", evidence: [], reason: "", check: PASSED },
          { id: "b", text: "I cut costs by 45%.", evidence: [], reason: "", check: { ok: false, violations: [{ kind: "metric", value: "45%", message: "states '45%'" }], unknown_evidence: [] } },
          { id: "c", text: "x".repeat(20), evidence: [], reason: "", check: PASSED },
          { id: "d", text: "Mine.", evidence: [], reason: "", check: PASSED },
          { id: "e", text: "", evidence: [], reason: "Your call.", check: PASSED },
          { id: "f", text: "Billing is fun.", evidence: [], reason: "", saved_question: "Why us?", check: PASSED },
        ],
      }),
    );
    const many = [
      field("Why do you want to work here?", { id: "a" }),
      field("Tell us about a cost you cut", { id: "b" }),
      field("Describe yourself in a few words", { id: "c", maxLength: 10 }),
      field("Anything else we should know?", { id: "d" }),
      field("Which team would you like to join?", { id: "e" }),
      field("What draws you to Initech?", { id: "f" }),
    ];
    const put = vi.fn(async (_frame: number, id: string) => (id === "d" ? "not_empty" : "filled"));
    const state = await draft(settings, 7, many, { applicationId: null, company: "", role: "" }, async () => Promise.reject(new Error("none")), put);
    expect(put.mock.calls.map((c) => c[1])).toEqual(["a", "d"]);
    // "f" is a starred answer the AI matched: the user puts it in after checking the match.
    expect(state.items.map((i) => i.filled)).toEqual([true, false, false, false, false, false]);
    expect(state.items[3]?.note).toContain("your own text");
    expect(await loadDrafts(7)).toEqual(state);
  });

  it("shows a starred answer the AI matched as already starred", async () => {
    const state = await starred();
    expect(state.items[0]).toMatchObject({ text: "Billing is fun.", savedQuestion: "Why us?", kept: true });
    expect(state.items[1]).toMatchObject({ savedQuestion: "", kept: false });
  });

  it("re-stars a starred answer under its saved question", async () => {
    await starred();
    fetchMock.mockReturnValueOnce(reply({ replaced: true, count: 1 }));
    const kept = await keepDraft(settings, 7, "a", "Billing is great.");
    expect(sent(1)).toEqual({ question: "Why us?", answer: "Billing is great." }); // replaces the starred one
    expect(kept.items[0]).toMatchObject({ kept: true, text: "Billing is great." });
  });

  it("un-stars an answer by removing the saved question", async () => {
    await starred();
    fetchMock.mockReturnValueOnce(reply({ removed: true, count: 0 }));
    const state = await unstarDraft(settings, 7, "a");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("http://127.0.0.1:8417/api/ext/answers/custom/remove");
    expect(sent(1)).toEqual({ question: "Why us?" });
    expect(state.items[0]).toMatchObject({ kept: false, savedQuestion: "" });
  });

  it("un-stars an answer starred from this form by its own question", async () => {
    await drafted();
    fetchMock.mockReturnValueOnce(reply({ replaced: false, count: 1 }));
    const kept = await keepDraft(settings, 7, "a", "I like billing.");
    expect(kept.items[0]).toMatchObject({ kept: true, savedQuestion: "Why do you want to work here?" });
    fetchMock.mockReturnValueOnce(reply({ removed: true, count: 0 }));
    await unstarDraft(settings, 7, "a");
    expect(sent(2)).toEqual({ question: "Why do you want to work here?" });
  });

  it("fills a field in its frame and says when it can't", async () => {
    await drafted();
    const put = vi.fn(async () => "filled");
    const state = await fillDraft(7, "a", "Billing.", put);
    expect(put).toHaveBeenCalledWith(0, "a", "Billing.");
    expect(state.items[0]?.filled).toBe(true);
    await expect(fillDraft(7, "a", "x", async () => "not_empty")).rejects.toThrow("text you typed");
    await expect(fillDraft(7, "a", "x", async () => "missing")).rejects.toThrow("Couldn't find");
    await expect(fillDraft(7, "zzz", "x", put)).rejects.toThrow("draft is gone");
    await expect(fillDraft(7, "a", "x".repeat(301), put)).rejects.toThrow("this field takes 300");
  });

  it("sends no limit above the server's and clips a long company or role", async () => {
    fetchMock.mockReturnValueOnce(reply({ used_posting: false, drafts: [] }));
    const huge = [field("Why do you want to work here?", { id: "a", maxLength: 524288 })];
    const long = { url: null, title: "T".repeat(500), company: "C".repeat(500), text: "x" };
    await draft(settings, 7, huge, { applicationId: null, company: "", role: "" }, async () => long);
    expect(sent(0).questions[0].max_chars).toBeNull();
    expect(sent(0).company).toHaveLength(200);
    expect(sent(0).role).toHaveLength(200);
  });

  it("doesn't bring back drafts cleared while the AI was still answering", async () => {
    let answer: (value: Response) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    const running = draft(settings, 7, fields, { applicationId: null, company: "", role: "" }, async () => Promise.reject(new Error("none")));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await clearDrafts(7);
    answer(new Response(JSON.stringify({ used_posting: false, drafts: [] }), { headers: { "Content-Type": "application/json" } }));
    await running;
    expect(await loadDrafts(7)).toBeNull();
  });

  it("calls a draft that never finished an error after a few minutes", async () => {
    const state = { ...startState("https://x.io", fields, { applicationId: null, company: "", role: "" }, 1000) };
    store["drafts:7"] = state;
    expect((await loadDrafts(7, 1000 + STALE_MS - 1))?.status).toBe("drafting");
    expect(await loadDrafts(7, 1000 + STALE_MS + 1)).toMatchObject({ status: "error" });
  });
});
