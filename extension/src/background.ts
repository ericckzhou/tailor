/** The background worker: the only part that talks to Tailor, and the only part that touches pages. */
import { ApiError, getBase64, getJson, loadSettings, postJson, type Settings } from "./api";
import { clearDrafts, draft, fillDraft, keepDraft, loadDrafts, pageKey, unstarDraft } from "./drafting";
import type { Application, FillOptions, PageContext, PageRequest, Reply, Request, TabReport } from "./messages";
import { type Answers, ELSEWHERE } from "./page/answers";
import type { FillData, FillReport, FilePayload } from "./page/fill";
import type { History } from "./page/history";
import type { TypedAnswer } from "./page/learn";
import { jobCountryFor } from "./page/places";
import type { Posting } from "./page/posting";
import type { DraftState } from "./page/screening";

const CONTENT = "content.js";

async function inject(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: [CONTENT] });
}

/** Run ``func`` in every frame the extension may touch; frames it can't reach are skipped. */
async function inFrames<A extends unknown[], R>(tabId: number, func: (...args: A) => R, args: A) {
  const results = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func, args });
  return results.map((r) => ({ frameId: r.frameId, value: r.result as Awaited<R> | undefined }));
}

async function capture(tabId: number): Promise<Posting> {
  await inject(tabId);
  const [main] = await chrome.scripting.executeScript({ target: { tabId }, func: () => globalThis.__tailor?.capture() });
  const posting = main?.result as Posting | undefined;
  if (!posting || !posting.text.trim()) throw new ApiError("Couldn't find a posting on this page.");
  return posting;
}

async function context(settings: Settings, tabId: number): Promise<PageContext> {
  const tab = await chrome.tabs.get(tabId);
  let posting: Posting | null = null;
  try {
    posting = await capture(tabId);
  } catch {
    // Pages the extension can't read (chrome://, the web store) still get the recent list.
  }
  const query = new URLSearchParams();
  if (tab.url && /^https?:/.test(tab.url)) query.set("url", tab.url);
  if (posting?.company) query.set("company", posting.company);
  if (posting?.title) query.set("role", posting.title);
  const [found, saved, place] = await Promise.all([
    getJson<{ matches: Application[]; recent: Application[] }>(settings, `/api/ext/applications?${query}`),
    answers(settings),
    jobPlace(tabId),
  ]);
  const countries = (saved.work_rights ?? []).map((r) => r.country);
  // Somewhere else only when the place names another country or region; a bare city is unknown.
  const jobCountry = jobCountryFor(place, countries, saved.answers, ELSEWHERE);
  return { title: posting?.title ?? "", company: posting?.company ?? "", ...found, place, countries, jobCountry };
}

/** The posting's location line, from whichever frame shows one. */
async function jobPlace(tabId: number): Promise<string> {
  try {
    const found = await inFrames(tabId, () => globalThis.__tailor?.place() ?? "", []);
    return found.map((f) => f.value ?? "").find(Boolean) ?? "";
  } catch {
    return "";
  }
}

async function sendPosting(settings: Settings, tabId: number): Promise<string> {
  const posting = await capture(tabId);
  const created = await postJson<{ id: string; path: string }>(settings, "/api/ext/postings", posting);
  const target = `${settings.base}${created.path}`;
  // Reuse an open Tailor tab rather than piling up new ones.
  const [open] = await chrome.tabs.query({ url: `${settings.base}/*` });
  if (open?.id !== undefined) {
    await chrome.tabs.update(open.id, { url: target, active: true });
    if (open.windowId !== undefined) await chrome.windows.update(open.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: target });
  }
  return posting.title || "the posting";
}

/** Keep this page's posting on the To apply list; answers what was queued, e.g. "Backend Developer at Initech". */
async function queuePosting(settings: Settings, tabId: number): Promise<string> {
  const posting = await capture(tabId);
  const queued = await postJson<{ id: string; company: string | null; role: string | null }>(settings, "/api/ext/queue", posting);
  const what = queued.role ?? "the job";
  return queued.company ? `${what} at ${queued.company}` : what;
}

async function answers(settings: Settings): Promise<Answers> {
  const body = await getJson<Answers>(settings, "/api/ext/answers");
  return { answers: body.answers, custom: body.custom, work_rights: body.work_rights ?? [], employers: body.employers ?? [] };
}

async function files(settings: Settings, options: FillOptions): Promise<FillData["files"]> {
  if (!options.applicationId) return {};
  const app = await getJson<Application>(settings, `/api/ext/applications/${encodeURIComponent(options.applicationId)}`);
  const base = `/api/ext/applications/${encodeURIComponent(app.id)}`;
  const out: FillData["files"] = {};
  const fetchFile = async (path: string, name: string): Promise<FilePayload> => ({ name, base64: await getBase64(settings, path) });
  if (options.attachResume && app.pdf_filename) out.resume = await fetchFile(`${base}/resume.pdf`, app.pdf_filename);
  if (options.attachLetter && app.letter_filename) out.cover_letter = await fetchFile(`${base}/cover-letter.pdf`, app.letter_filename);
  return out;
}

function merge(reports: { frameId: number; value: FillReport | undefined }[]): TabReport {
  const total: TabReport = { filled: [], attached: [], kept: 0, left: [], added: [], problems: [] };
  for (const { frameId, value } of reports) {
    if (!value) continue;
    total.filled.push(...value.filled);
    total.attached.push(...value.attached);
    total.kept += value.kept;
    total.left.push(...value.left.map((field) => ({ ...field, frameId })));
    total.added!.push(...(value.added ?? []));
    total.problems!.push(...(value.problems ?? []));
  }
  return total;
}

/** Jobs, schools and skills for an experience step: the picked application's own resume, else the profile. */
async function history(settings: Settings, options: FillOptions): Promise<History | undefined> {
  const query = options.applicationId ? `?${new URLSearchParams({ application_id: options.applicationId })}` : "";
  try {
    return await getJson<History>(settings, `/api/ext/history${query}`);
  } catch {
    return undefined; // the rest of the form still fills
  }
}

async function fill(settings: Settings, tabId: number, options: FillOptions): Promise<TabReport> {
  const data: FillData = {
    ...(await answers(settings)),
    jobCountry: options.jobCountry,
    files: await files(settings, options),
    history: await history(settings, options),
  };
  await inject(tabId);
  const report = merge(
    await inFrames(tabId, (d: FillData, follow: boolean) => globalThis.__tailor?.fill(d, follow), [data, options.follow]),
  );
  if (options.follow) await follow(tabId, options);
  else await unfollow(tabId);
  return report;
}

/** A tab whose form Tailor keeps filling: the fill's options, and the site they were given for. */
interface Following {
  options: FillOptions;
  origin: string;
}

const followKey = (tabId: number) => `following:${tabId}`;

async function follow(tabId: number, options: FillOptions): Promise<void> {
  const tab = await chrome.tabs.get(tabId);
  const origin = tab.url ? new URL(tab.url).origin : "";
  const value: Following = { options, origin };
  await chrome.storage.session.set({ [followKey(tabId)]: value });
}

async function unfollow(tabId: number): Promise<void> {
  await chrome.storage.session.remove(followKey(tabId));
}

/**
 * A followed tab finished loading a page: a form that reloads between steps (rather than redrawing)
 * is filled again, on the same site only. Sites outside the extension's host list can't be reached
 * once the page changes; those are left alone.
 */
async function refollow(tabId: number, url: string | undefined): Promise<void> {
  const key = followKey(tabId);
  const following = (await chrome.storage.session.get(key))[key] as Following | undefined;
  if (!following) return;
  if (!url || !/^https?:/.test(url) || new URL(url).origin !== following.origin) {
    await unfollow(tabId);
    return;
  }
  try {
    // A page that redraws its steps in place keeps its own watch; only a fresh page needs filling.
    const [main] = await chrome.scripting.executeScript({ target: { tabId }, func: () => !!globalThis.__tailor });
    if (main?.result) return;
    await fill(await loadSettings(), tabId, following.options);
  } catch {
    // Tailor stopped, or the page can't be scripted any more; the user can still fill from the popup.
  }
}

/** Ask the AI which saved answer each left field wants (it sees labels, never answers), then fill those. */
async function match(settings: Settings, tabId: number, fields: TabReport["left"], jobCountry: string): Promise<TabReport> {
  const asked = fields.filter((f) => f.reason === "unknown" && f.kind !== "file" && f.label);
  if (!asked.length) return { filled: [], attached: [], kept: 0, left: [] };
  // A script-drawn dropdown asks the same as a select; its options are unknown until it is opened.
  const body = {
    fields: asked.map(({ id, label, kind, options }) => ({
      id,
      label,
      kind: kind === "choice" || kind === "multi" ? "select" : kind,
      options: options.slice(0, 50),
    })),
  };
  const { matches } = await postJson<{ matches: Record<string, string> }>(settings, "/api/ext/match-fields", body);
  if (!Object.keys(matches).length) return { filled: [], attached: [], kept: 0, left: asked };
  const data: FillData = { ...(await answers(settings)), jobCountry, files: {} };
  const report = merge(
    await inFrames(tabId, (m: Record<string, string>, d: FillData) => globalThis.__tailor?.fillMatched(m, d), [matches, data]),
  );
  // Fields the AI couldn't place stay on the list for the user.
  return { ...report, left: [...report.left, ...asked.filter((f) => !(f.id in matches))] };
}

/** The custom questions the user answered on this page, across its frames, once each. */
async function typed(settings: Settings, tabId: number): Promise<TypedAnswer[]> {
  await inject(tabId);
  const { custom } = await answers(settings);
  const found = await inFrames(tabId, (saved: Answers["custom"]) => globalThis.__tailor?.typed?.(saved) ?? [], [custom]);
  const seen = new Set<string>();
  return found
    .flatMap((frame) => frame.value ?? [])
    .filter((item) => {
      const key = item.question.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** Keep each answer in the answer bank; one that changes a saved answer keeps that question's wording. */
async function keepTyped(settings: Settings, picked: TypedAnswer[]): Promise<number> {
  for (const item of picked) {
    await postJson(settings, "/api/ext/answers/custom", { question: item.replaces || item.question, answer: item.answer });
  }
  return picked.length;
}

/** Put a reviewed answer into one field, in the frame it is in. */
async function putText(tabId: number, frameId: number, fieldId: string, text: string): Promise<string | undefined> {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: (id: string, value: string) => globalThis.__tailor?.fillText(id, value),
    args: [fieldId, text],
  });
  return result?.result as string | undefined;
}

/** The text in one field now, in the frame it is in; undefined when the field is gone. */
async function readText(tabId: number, frameId: number, fieldId: string): Promise<string | undefined> {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: (id: string) => globalThis.__tailor?.readText(id),
    args: [fieldId],
  });
  return (result?.result as string | null | undefined) ?? undefined;
}

/** Star a draft as it reads in the form now, edits included; the draft itself when the box is gone or empty. */
async function starDraft(settings: Settings, tabId: number, id: string): Promise<DraftState> {
  const item = (await loadDrafts(tabId))?.items.find((i) => i.id === id);
  const onPage = item ? await readText(tabId, item.frameId, id).catch(() => undefined) : undefined;
  return keepDraft(settings, tabId, id, onPage?.trim() ? onPage : (item?.text ?? ""));
}

/** This tab's drafts, unless the tab has moved to another page since. */
async function draftsFor(tabId: number) {
  const state = await loadDrafts(tabId);
  if (!state) return null;
  const tab = await chrome.tabs.get(tabId);
  return state.url === pageKey(tab.url) ? state : null;
}

async function handle(request: Request): Promise<unknown> {
  const settings = await loadSettings();
  switch (request.type) {
    case "hello":
      return getJson<{ app: string; version: string }>(settings, "/api/ext/hello");
    case "context":
      return context(settings, request.tabId);
    case "capture":
      return sendPosting(settings, request.tabId);
    case "queue":
      return queuePosting(settings, request.tabId);
    case "fill":
      return fill(settings, request.tabId, request.options);
    case "match":
      return match(settings, request.tabId, request.fields, request.jobCountry);
    case "draft":
      return draft(settings, request.tabId, request.fields, request.job, () => capture(request.tabId), (frameId, id, text) =>
        putText(request.tabId, frameId, id, text),
      );
    case "drafts":
      return draftsFor(request.tabId);
    case "fillDraft":
      return fillDraft(request.tabId, request.id, request.text, (frameId, id, text) =>
        putText(request.tabId, frameId, id, text),
      );
    case "keepDraft":
      return starDraft(settings, request.tabId, request.id);
    case "unstarDraft":
      return unstarDraft(settings, request.tabId, request.id);
    case "clearDrafts":
      return clearDrafts(request.tabId);
    case "typed":
      return typed(settings, request.tabId);
    case "keepTyped":
      return keepTyped(settings, request.answers);
  }
}

function message(error: unknown): string {
  if (error instanceof Error) {
    if (/Cannot access|cannot be scripted|chrome:\/\//i.test(error.message)) return "Chrome doesn't let extensions work on this page.";
    return error.message;
  }
  return String(error);
}

chrome.runtime.onMessage.addListener((request: Request | PageRequest, sender, respond: (reply: Reply<unknown>) => void) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (sender.tab) {
    // A page's content script: it may only stop following its own tab.
    if (request.type !== "stopFollowing" || sender.tab.id === undefined) return false;
    const tabId = sender.tab.id;
    // Every frame of the tab stops, not only the one whose checklist was closed.
    Promise.all([unfollow(tabId), inFrames(tabId, () => globalThis.__tailor?.stop(), [])]).then(
      () => respond({ ok: true, value: null }),
      (error: unknown) => respond({ ok: false, error: message(error) }),
    );
    return true;
  }
  if (request.type === "stopFollowing") return false;
  handle(request).then(
    (value) => respond({ ok: true, value }),
    (error: unknown) => respond({ ok: false, error: message(error) }),
  );
  return true; // answering asynchronously
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void clearDrafts(tabId);
  void unfollow(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status === "complete") void refollow(tabId, tab.url);
});
