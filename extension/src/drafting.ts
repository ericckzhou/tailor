/**
 * Screening-question drafts, run by the background worker. The state lives in session storage per tab,
 * so a draft that takes half a minute survives the popup closing, and is gone when the browser closes.
 */
import { postJson, type Settings } from "./api";
import type { DraftJob, TabReport } from "./messages";
import type { Posting } from "./page/posting";
import { DRAFTS_KEY, isScreeningQuestion, withItem, type Check, type DraftItem, type DraftState } from "./page/screening";

export const MAX_DRAFTED = 12; // the server's limit per call
const MAX_CHARS = 10_000; // the largest field limit the server takes; above it, no limit is sent
const MAX_LABEL = 200; // the server's limit on company and role
/** Longer than the server's AI timeout: a state still drafting after this was cut off (the worker stopped). */
export const STALE_MS = 4 * 60_000;
const KEEP_ALIVE_MS = 20_000;
const PASSED: Check = { ok: true, violations: [], unknown_evidence: [] };

interface ServerDraft {
  id: string;
  text: string;
  evidence: string[];
  reason: string;
  /** Set when this is the user's starred answer to that saved question, word for word. */
  saved_question?: string;
  check: Check;
}

/** The page address a draft belongs to; the hash is left out, since forms move through steps by it. */
export function pageKey(url: string | undefined): string {
  return (url ?? "").split("#")[0] ?? "";
}

/** The fields worth drafting, as the popup will list them, before the AI has answered. */
export function startState(url: string, fields: TabReport["left"], job: DraftJob, now = Date.now()): DraftState {
  const items: DraftItem[] = fields
    .filter(isScreeningQuestion)
    .slice(0, MAX_DRAFTED)
    .map((f) => ({
      id: f.id,
      frameId: f.frameId,
      question: f.label,
      maxLength: f.maxLength,
      text: "",
      evidence: [],
      reason: "",
      check: PASSED,
      filled: false,
      kept: false,
      savedQuestion: "",
      note: "",
    }));
  return { url: pageKey(url), started: now, status: "drafting", error: "", ...job, usedPosting: false, items };
}

/** ``state`` with the server's drafts in place; questions it skipped keep their empty text. */
export function withDrafts(state: DraftState, drafts: ServerDraft[], usedPosting: boolean): DraftState {
  const byId = new Map(drafts.map((d) => [d.id, d]));
  const items = state.items.map((item) => {
    const d = byId.get(item.id);
    if (!d) return item;
    const savedQuestion = d.saved_question ?? "";
    return { ...item, text: d.text, evidence: d.evidence, reason: d.reason, check: d.check, savedQuestion, kept: !!savedQuestion };
  });
  return { ...state, status: "done", usedPosting, items };
}

export async function loadDrafts(tabId: number, now = Date.now()): Promise<DraftState | null> {
  const key = DRAFTS_KEY(tabId);
  const stored = (await chrome.storage.session.get(key))[key] as DraftState | undefined;
  if (stored?.status === "drafting" && now - stored.started > STALE_MS) {
    return { ...stored, status: "error", error: "Drafting stopped before the AI answered. Draft again." };
  }
  return stored ?? null;
}

/** One change to a tab's drafts at a time, so two edits can't each save over the other. */
const queues = new Map<number, Promise<unknown>>();

export function serial<T>(tabId: number, work: () => Promise<T>): Promise<T> {
  const run = (queues.get(tabId) ?? Promise.resolve()).then(work, work);
  const tail = run.catch(() => undefined);
  queues.set(tabId, tail);
  void tail.then(() => {
    if (queues.get(tabId) === tail) queues.delete(tabId);
  });
  return run;
}

/** Save a drafting run's result unless the drafts were cleared or drafted again meanwhile. */
function saveIfCurrent(tabId: number, state: DraftState): Promise<DraftState> {
  return serial(tabId, async () => {
    const stored = await loadDrafts(tabId);
    return stored?.started === state.started ? saveDrafts(tabId, state) : state;
  });
}

export async function saveDrafts(tabId: number, state: DraftState): Promise<DraftState> {
  await chrome.storage.session.set({ [DRAFTS_KEY(tabId)]: state });
  return state;
}

export function clearDrafts(tabId: number): Promise<void> {
  return serial(tabId, () => chrome.storage.session.remove(DRAFTS_KEY(tabId)));
}

/** Chrome stops an idle worker after 30 seconds; an extension API call now and then keeps it up during a long fetch. */
function keepAlive(): () => void {
  const timer = setInterval(() => void chrome.runtime.getPlatformInfo(), KEEP_ALIVE_MS);
  return () => clearInterval(timer);
}

function job(state: DraftState) {
  return { application_id: state.applicationId, company: state.company, role: state.role };
}

/** Puts ``text`` into a field, in the frame it is in, and says what happened. */
export type Put = (frameId: number, fieldId: string, text: string) => Promise<string | undefined>;

/**
 * A draft that may go into the form as it is: written, backed by the resume, and within the box's limit.
 * A starred answer the AI matched to this question waits for the user: the match may be wrong.
 */
export function readyToPut(item: DraftItem): boolean {
  if (item.savedQuestion) return false;
  return !!item.text.trim() && item.check.ok && !item.filled && !(item.maxLength && item.text.length > item.maxLength);
}

const NOT_PUT: Record<string, string> = {
  not_empty: "The box holds your own text, so it was left as it is.",
};

/** Put every draft that's ready into its box; a box the user typed in is left alone. */
async function putReady(state: DraftState, put: Put): Promise<DraftState> {
  let next = state;
  for (const item of state.items.filter(readyToPut)) {
    const result = await put(item.frameId, item.id, item.text);
    const change = result === "filled" ? { filled: true } : { note: NOT_PUT[result ?? ""] ?? "Couldn't find the box. Fill the form again." };
    next = withItem(next, item.id, change);
  }
  return next;
}

/**
 * Draft every screening question in ``fields``; the page's posting is sent when no saved one is known.
 * With ``put``, each draft that passes its check goes straight into its box.
 */
export async function draft(
  settings: Settings,
  tabId: number,
  fields: TabReport["left"],
  wanted: DraftJob,
  readPosting: () => Promise<Posting>,
  put?: Put,
): Promise<DraftState> {
  const tab = await chrome.tabs.get(tabId);
  const start = startState(tab.url ?? "", fields, wanted);
  if (!start.items.length) throw new Error("None of the fields left looks like a question to write an answer to.");
  let posting: Posting | null = null;
  try {
    posting = await readPosting();
  } catch {
    // The form page may not show the posting; the saved application's posting is used when there is one.
  }
  const state = await serial(tabId, () =>
    saveDrafts(tabId, {
      ...start,
      company: (start.company || posting?.company || "").slice(0, MAX_LABEL),
      role: (start.role || posting?.title || "").slice(0, MAX_LABEL),
    }),
  );
  const stop = keepAlive();
  try {
    const body = {
      ...job(state),
      posting: posting?.text.slice(0, 50_000) ?? "",
      // The form's address, so answers prepared for a queued job with this link are used.
      page_url: state.url.slice(0, 2000) || null,
      questions: state.items.map((item) => ({
        id: item.id,
        question: item.question,
        kind: fields.find((f) => f.id === item.id)?.kind === "text" ? "text" : "textarea",
        max_chars: item.maxLength && item.maxLength <= MAX_CHARS ? item.maxLength : null,
      })),
    };
    const result = await postJson<{ drafts: ServerDraft[]; used_posting: boolean }>(settings, "/api/ext/draft-answers", body);
    const drafted = withDrafts(state, result.drafts, result.used_posting);
    return await saveIfCurrent(tabId, put ? await putReady(drafted, put) : drafted);
  } catch (error) {
    await saveIfCurrent(tabId, { ...state, status: "error", error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    stop();
  }
}

async function current(tabId: number, id: string): Promise<{ state: DraftState; item: DraftItem }> {
  const state = await loadDrafts(tabId);
  const item = state?.items.find((i) => i.id === id);
  if (!state || !item) throw new Error("That draft is gone; draft the answers again.");
  return { state, item };
}

/**
 * Star this answer: keep it in the answer bank as the default for its question (the saved question it
 * was matched to, when it was), so later forms use it without the AI writing a new one.
 */
export function keepDraft(settings: Settings, tabId: number, id: string, text: string): Promise<DraftState> {
  return serial(tabId, async () => {
    const { state, item } = await current(tabId, id);
    if (!text.trim()) throw new Error("Write an answer before saving it.");
    const question = item.savedQuestion || item.question;
    await postJson(settings, "/api/ext/answers/custom", { question, answer: text.trim() });
    return saveDrafts(tabId, withItem(state, id, { text, kept: true, savedQuestion: question }));
  });
}

/** Un-star this answer: drop its saved question and answer from the answer bank. */
export function unstarDraft(settings: Settings, tabId: number, id: string): Promise<DraftState> {
  return serial(tabId, async () => {
    const { state, item } = await current(tabId, id);
    await postJson(settings, "/api/ext/answers/custom/remove", { question: item.savedQuestion || item.question });
    return saveDrafts(tabId, withItem(state, id, { kept: false, savedQuestion: "" }));
  });
}

/** Put the answer into its field. ``put`` runs in the field's frame and reports what happened. */
export function fillDraft(tabId: number, id: string, text: string, put: Put): Promise<DraftState> {
  return serial(tabId, async () => {
    const { state, item } = await current(tabId, id);
    if (item.maxLength && text.length > item.maxLength) {
      throw new Error(`That answer is ${text.length} characters; this field takes ${item.maxLength}. Shorten it first.`);
    }
    const result = await put(item.frameId, id, text);
    if (result === "not_empty") throw new Error("That field holds text you typed; it was left as it is.");
    if (result !== "filled") throw new Error("Couldn't find that field any more. Fill the form again, then draft again.");
    return saveDrafts(tabId, withItem(state, id, { text, filled: true, note: "" }));
  });
}
