/** The background worker: the only part that talks to Tailor, and the only part that touches pages. */
import { ApiError, getBase64, getJson, loadAutoFill, loadSettings, postJson, type Settings } from "./api";
import { clearDrafts, draft, fillDraft, keepDraft, loadDrafts, pageKey, unstarDraft } from "./drafting";
import type {
  Application,
  Attached,
  ExpectedAttachments,
  FillOptions,
  PageContext,
  PageRequest,
  Reply,
  Request,
  StagedAttempt,
  TabReport,
} from "./messages";
import { type Answers, ELSEWHERE } from "./page/answers";
import type { FillData, FillReport, FilePayload } from "./page/fill";
import type { History } from "./page/history";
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
  const [found, saved, place, staged, attemptMatch, attached] = await Promise.all([
    getJson<{ matches: Application[]; recent: Application[] }>(settings, `/api/ext/applications?${query}`),
    answers(settings),
    jobPlace(tabId),
    // The rest of the popup still works without them (an older Tailor has no staged applications).
    getJson<{ attempts: StagedAttempt[] }>(settings, "/api/ext/attempts").catch(() => ({ attempts: [] })),
    matchFor(settings, tab.url).then((m) => m?.id ?? null),
    currentAttachment(tabId),
  ]);
  const countries = (saved.work_rights ?? []).map((r) => r.country);
  // Somewhere else only when the place names another country or region; a bare city is unknown.
  const jobCountry = jobCountryFor(place, countries, saved.answers, ELSEWHERE);
  const attempts = staged.attempts.filter((a) => a.manifest);
  return {
    title: posting?.title ?? "",
    company: posting?.company ?? "",
    ...found,
    place,
    countries,
    jobCountry,
    attempts,
    attemptMatch,
    attached,
    canConfirm: !!attached?.reviewToken && await hasReceipt(tabId, attached),
  };
}

/** The staged application for exactly this page's job (by its job key, never a guess), or null. */
interface AttemptMatch {
  id: string;
  generation: number;
  manifest_sha256: string;
  company: string;
  role: string;
  has_letter: boolean;
}

async function matchFor(settings: Settings, url: string | undefined): Promise<AttemptMatch | null> {
  if (!url || !/^https:/.test(url)) return null;
  try {
    const found = await getJson<{ match: AttemptMatch | null }>(settings, `/api/ext/attempts/match?${new URLSearchParams({ url })}`);
    return found.match;
  } catch {
    return null; // a link Tailor won't key matches nothing
  }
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

/** A staged application's files, exactly the generation named; refused once it is no longer waiting to be sent. */
async function stagedFiles(
  settings: Settings,
  attempt: { id: string; generation: number },
  { resume, letter }: { resume: boolean; letter: boolean },
): Promise<{ files: FillData["files"]; staged: StagedAttempt }> {
  const { attempts } = await getJson<{ attempts: StagedAttempt[] }>(settings, "/api/ext/attempts");
  const staged = attempts.find((a) => a.id === attempt.id && a.generation === attempt.generation);
  if (!staged?.manifest) throw new ApiError("Those staged files changed or were sent already. Open the popup again.");
  const base = `/api/ext/attempts/${encodeURIComponent(staged.id)}/generations/${staged.generation}`;
  const files: FillData["files"] = {};
  if (resume) files.resume = { name: staged.manifest.resume.filename, base64: await getBase64(settings, `${base}/resume.pdf`) };
  if (letter && staged.manifest.letter) {
    files.cover_letter = { name: staged.manifest.letter.filename, base64: await getBase64(settings, `${base}/letter.pdf`) };
  }
  return { files, staged };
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
  if (options.attempt) return fillStaged(settings, tabId, options, options.attempt);
  const data: FillData = {
    ...(await answers(settings)),
    jobCountry: options.jobCountry,
    files: await files(settings, options),
    history: await history(settings, options),
  };
  await inject(tabId);
  const report = merge(
    await inFrames(
      tabId,
      (d: FillData, follow: boolean, save: boolean) => globalThis.__tailor?.fill(d, follow, save),
      [data, options.follow, options.autosave ?? false],
    ),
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

// What Tailor offered to attach in a tab (waiting for the form), what it attached there, and whether the
// user stopped filling the tab. Kept in session storage, so they go when the browser closes.
const armedKey = (tabId: number) => `armed:${tabId}`;
const attachedKey = (tabId: number) => `attached:${tabId}`;
const stoppedKey = (tabId: number) => `stopped:${tabId}`;

interface Armed extends Attached {
  sessionId: string;
}

async function attachedIn(tabId: number): Promise<Attached | null> {
  const key = attachedKey(tabId);
  return ((await chrome.storage.session.get(key))[key] as Attached | undefined) ?? null;
}

async function topDocument(tabId: number): Promise<string | undefined> {
  const [top] = await chrome.scripting.executeScript({ target: { tabId }, func: () => true });
  return top?.documentId;
}

async function currentAttachment(tabId: number): Promise<Attached | null> {
  const attached = await attachedIn(tabId);
  if (!attached?.documentId) return null;
  try {
    return await topDocument(tabId) === attached.documentId ? attached : null;
  } catch {
    return null;
  }
}

const targetDocument = (tabId: number, documentId: string) => ({ tabId, documentIds: [documentId] });

function attachment(staged: StagedAttempt, match: AttemptMatch, url: string, documentId: string): Attached {
  if (!staged.manifest || staged.manifest_sha256 !== match.manifest_sha256) {
    throw new ApiError("The staged documents changed. Open the popup again.");
  }
  const expected: ExpectedAttachments = { resume: staged.manifest.resume };
  if (staged.manifest.letter) expected.cover_letter = staged.manifest.letter;
  return { attemptId: match.id, generation: match.generation, manifest_sha256: match.manifest_sha256,
    company: match.company, role: match.role, documentId, url, expected };
}

function attachedAll(expected: ExpectedAttachments, names: string[]): boolean {
  const files = Object.values(expected);
  return !!expected.resume && Array.isArray(names) && names.length === files.length &&
    files.every((file) => names.filter((name) => name === file.filename).length === 1);
}

async function stillOnForm(tabId: number, binding: Attached): Promise<boolean> {
  return (await chrome.tabs.get(tabId)).url === binding.url && await topDocument(tabId) === binding.documentId;
}

async function fillStaged(settings: Settings, tabId: number, options: FillOptions,
                          picked: NonNullable<FillOptions["attempt"]>): Promise<TabReport> {
  const url = (await chrome.tabs.get(tabId)).url;
  if (!url || !onJobSite(url)) throw new ApiError("Open the supported posting's own application page to attach staged PDFs.");
  const documentId = await topDocument(tabId);
  const match = await matchFor(settings, url);
  if (!documentId || !match || match.id !== picked.id || match.generation !== picked.generation) {
    throw new ApiError("The current document does not match the exact staged requisition and generation.");
  }
  await chrome.storage.session.remove([armedKey(tabId), attachedKey(tabId), followKey(tabId)]);
  const [{ files, staged }, saved, experience] = await Promise.all([
    stagedFiles(settings, picked, { resume: options.attachResume, letter: options.attachLetter }),
    answers(settings),
    history(settings, options),
  ]);
  const binding = attachment(staged, match, url, documentId);
  if ((await matchFor(settings, url))?.manifest_sha256 !== binding.manifest_sha256 || !await stillOnForm(tabId, binding)) {
    throw new ApiError("The application document or staged generation changed before filling.");
  }
  const target = targetDocument(tabId, documentId);
  await chrome.scripting.executeScript({ target, files: [CONTENT] });
  const [result] = await chrome.scripting.executeScript({
    target,
    func: (data: FillData, follow: boolean, href: string) => globalThis.__tailor?.fill(data, follow, false, href),
    args: [{ ...saved, jobCountry: options.jobCountry, history: experience, files }, options.follow, url],
  });
  const report = merge([{ frameId: 0, value: result?.result }]);
  if (attachedAll(binding.expected, report.attached) && await stillOnForm(tabId, binding)) {
    await chrome.storage.session.set({ [attachedKey(tabId)]: binding });
  }
  return report;
}

/** Whether ``url`` is on a job site the manifest lets the extension into (https only, never Tailor itself). */
export function onJobSite(url: string, patterns: string[] = chrome.runtime.getManifest().host_permissions ?? []): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  return patterns.some((pattern) => {
    const found = /^https:\/\/(\*\.)?([^/*]+)\/\*$/.exec(pattern);
    if (!found) return false;
    const [, any, host] = found;
    return parsed.hostname === host || (!!any && parsed.hostname.endsWith(`.${host}`));
  });
}

/**
 * A job site's page finished loading: when exactly one staged application is this page's job, hand the
 * page its files and answers to fill once the form shows. Nothing happens when auto-fill is off, the user
 * stopped filling this tab, Tailor already follows the tab, or this generation was attached here already.
 */
async function autoFill(tabId: number, url: string | undefined): Promise<void> {
  if (!url || !onJobSite(url)) return;
  const keys = [followKey(tabId), stoppedKey(tabId), attachedKey(tabId)];
  const stored = await chrome.storage.session.get(keys);
  if (stored[followKey(tabId)] || stored[stoppedKey(tabId)]) return;
  if (!(await loadAutoFill())) return;
  const settings = await loadSettings();
  const documentId = await topDocument(tabId);
  const match = await matchFor(settings, url);
  if (!documentId || !match) return;
  const done = stored[attachedKey(tabId)] as Attached | undefined;
  if (done && done.attemptId === match.id && done.generation === match.generation) return;

  const [{ files, staged }, saved, history] = await Promise.all([
    stagedFiles(settings, match, { resume: true, letter: true }),
    answers(settings),
    getJson<History>(settings, "/api/ext/history").catch(() => undefined),
  ]);
  const armed: Armed = { ...attachment(staged, match, url, documentId), sessionId: crypto.randomUUID() };
  if ((await matchFor(settings, url))?.manifest_sha256 !== armed.manifest_sha256 ||
      !await stillOnForm(tabId, armed) || (await chrome.storage.session.get(stoppedKey(tabId)))[stoppedKey(tabId)]) return;
  const target = targetDocument(tabId, documentId);
  await chrome.scripting.executeScript({ target, files: [CONTENT] });
  const [place] = await chrome.scripting.executeScript({ target, func: () => globalThis.__tailor?.place() ?? "" });
  const countries = (saved.work_rights ?? []).map((r) => r.country);
  const jobCountry = jobCountryFor(place?.result ?? "", countries, saved.answers, ELSEWHERE);
  await chrome.storage.session.set({ [armedKey(tabId)]: armed });
  const data: FillData = { ...saved, jobCountry, files, history };
  await chrome.scripting.executeScript({
    target,
    func: (d: FillData, href: string, session: string) => globalThis.__tailor?.autoFill(d, href, session),
    args: [data, url, armed.sessionId],
  });
}

/** The page put the armed files on its form: bind the tab to them, and keep following the form's steps. */
async function attachedNow(tabId: number, documentId: string | undefined, request: { sessionId: string; names: string[] }): Promise<void> {
  const key = armedKey(tabId);
  const armed = (await chrome.storage.session.get(key))[key] as Armed | undefined;
  if (!armed || armed.documentId !== documentId || armed.sessionId !== request.sessionId ||
      !attachedAll(armed.expected, request.names) || !await stillOnForm(tabId, armed)) return;
  const { sessionId: _sessionId, ...attached } = armed;
  await chrome.storage.session.set({ [attachedKey(tabId)]: attached });
  await chrome.storage.session.remove(key);
}

async function hasReceipt(tabId: number, attached: Attached): Promise<boolean> {
  const [result] = await chrome.scripting.executeScript({
    target: targetDocument(tabId, attached.documentId),
    func: (binding: string) => globalThis.__tailor?.hasReceipt(binding) === true,
    args: [attached.manifest_sha256],
  });
  return result?.documentId === attached.documentId && result.result === true;
}

async function reviewSubmission(settings: Settings, tabId: number, documentId: string): Promise<void> {
  const attached = await currentAttachment(tabId);
  if (!attached || attached.documentId !== documentId || !await stillOnForm(tabId, attached)) {
    throw new ApiError("Open the original filled application document to review its attachments.");
  }
  const target = targetDocument(tabId, attached.documentId);
  const [prepared] = await chrome.scripting.executeScript({
    target,
    func: (url: string, expected: ExpectedAttachments, binding: string) => globalThis.__tailor?.prepareReview(url, expected, binding),
    args: [attached.url, attached.expected, attached.manifest_sha256],
  });
  if (prepared?.result !== null) throw new ApiError(prepared?.result ?? "The application document changed before review.");
  const { review_token: reviewToken } = await postJson<{ review_token: string }>(
    settings, `/api/ext/attempts/${encodeURIComponent(attached.attemptId)}/approve`, {
      generation: attached.generation, manifest_sha256: attached.manifest_sha256,
      decision: "approve_for_manual_submission", url: attached.url, document_id: attached.documentId,
    },
  );
  const [armed] = await chrome.scripting.executeScript({
    target, func: (binding: string) => globalThis.__tailor?.armReview(binding), args: [attached.manifest_sha256],
  });
  const current = await currentAttachment(tabId);
  if (!armed?.result || current?.documentId !== attached.documentId || current.manifest_sha256 !== attached.manifest_sha256) {
    throw new ApiError("The form changed during review. Review again before submitting.");
  }
  await chrome.storage.session.set({ [attachedKey(tabId)]: { ...attached, reviewToken } });
}

/**
 * "I submitted this": record the documents Tailor attached in this tab as sent, then close the tab. Uses
 * only what was recorded at attach time, never anything the page says. The tab stays open on any error.
 */
async function confirmSubmitted(settings: Settings, tabId: number, documentId: string | undefined): Promise<string> {
  const attached = await currentAttachment(tabId);
  if (!attached?.reviewToken || attached.documentId !== documentId || !await hasReceipt(tabId, attached)) {
    throw new ApiError("Tailor could not verify a receipt in the reviewed document. Confirm from To apply if the ATS received it.");
  }
  const receiptUrl = (await chrome.tabs.get(tabId)).url;
  const done = await postJson<{ attempt?: { state?: string } }>(
    settings,
    `/api/ext/attempts/${encodeURIComponent(attached.attemptId)}/confirm`,
    { generation: attached.generation, manifest_sha256: attached.manifest_sha256, decision: "submitted",
      url: attached.url, document_id: attached.documentId, review_token: attached.reviewToken },
  );
  const state = done.attempt?.state;
  if (state !== "applied") {
    throw new ApiError(`Tailor has your confirmation but couldn't finish saving it (${state ?? "unknown"}). Finish it on the To apply page.`);
  }
  const current = await currentAttachment(tabId);
  if (current?.documentId === attached.documentId && current.manifest_sha256 === attached.manifest_sha256 &&
      await hasReceipt(tabId, current).catch(() => false) && (await chrome.tabs.get(tabId)).url === receiptUrl) {
    await chrome.tabs.remove(tabId);
  }
  return `${attached.role} at ${attached.company}`;
}

/** Drop everything kept about a tab's application. */
async function forget(tabId: number): Promise<void> {
  await chrome.storage.session.remove([armedKey(tabId), attachedKey(tabId), stoppedKey(tabId), followKey(tabId)]);
}

/** On a page that says the application went in, offer "I submitted this" for what was attached here. */
async function offerConfirm(tabId: number): Promise<void> {
  const attached = await currentAttachment(tabId);
  if (!attached || !await hasReceipt(tabId, attached)) return;
  await chrome.scripting.executeScript({
    target: targetDocument(tabId, attached.documentId),
    func: () => globalThis.__tailor?.offerConfirm() ?? false,
  });
}

/** A tab finished loading: fill a followed form again, start an auto-fill, or offer the confirmation. */
async function loaded(tabId: number, url: string | undefined): Promise<void> {
  await refollow(tabId, url);
  for (const step of [() => autoFill(tabId, url), () => offerConfirm(tabId)]) {
    try {
      await step();
    } catch {
      // Tailor isn't running or connected, or the page can't be scripted: the popup still works.
    }
  }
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
    case "review":
      return reviewSubmission(settings, request.tabId, request.documentId);
    case "confirm":
      return confirmSubmitted(settings, request.tabId, request.documentId);
  }
}

const MAX_QUESTION = 300;
const MAX_ANSWER = 2000;

/** Keep an answer the user gave on a form; the page sent it, so it is checked before it goes to Tailor. */
async function saveAnswer(request: { question: unknown; answer: unknown }): Promise<void> {
  const { question, answer } = request;
  if (typeof question !== "string" || typeof answer !== "string") throw new Error("Not an answer.");
  if (!question.trim() || !answer.trim() || question.length > MAX_QUESTION || answer.length > MAX_ANSWER) {
    throw new Error("Not an answer that can be saved.");
  }
  await postJson(await loadSettings(), "/api/ext/answers/custom", { question: question.trim(), answer: answer.trim() });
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
    const tabId = sender.tab.id;
    if (tabId === undefined) return false;
    if (request.type === "attached") {
      if (sender.frameId !== 0) return false;
      attachedNow(tabId, sender.documentId, request).then(
        () => respond({ ok: true, value: null }),
        (error: unknown) => respond({ ok: false, error: message(error) }),
      );
      return true;
    }
    if (request.type === "confirmSubmitted") {
      if (sender.frameId !== 0) return false;
      loadSettings()
        .then((settings) => confirmSubmitted(settings, tabId, sender.documentId))
        .then(
          (value) => respond({ ok: true, value }),
          (error: unknown) => respond({ ok: false, error: message(error) }),
        );
      return true;
    }
    if (request.type === "saveAnswer") {
      saveAnswer(request).then(
        () => respond({ ok: true, value: null }),
        (error: unknown) => respond({ ok: false, error: message(error) }),
      );
      return true;
    }
    // Otherwise a page's content script may only stop following its own tab.
    if (request.type !== "stopFollowing") return false;
    // Every frame of the tab stops, not only the one whose checklist was closed; no auto-fill starts here again.
    Promise.all([
      unfollow(tabId),
      chrome.storage.session.remove(armedKey(tabId)),
      chrome.storage.session.set({ [stoppedKey(tabId)]: true }),
      inFrames(tabId, () => globalThis.__tailor?.stop(), []),
    ]).then(
      () => respond({ ok: true, value: null }),
      (error: unknown) => respond({ ok: false, error: message(error) }),
    );
    return true;
  }
  // A page's requests never come without a tab.
  if (
    request.type === "stopFollowing" ||
    request.type === "saveAnswer" ||
    request.type === "attached" ||
    request.type === "confirmSubmitted"
  ) {
    return false;
  }
  handle(request).then(
    (value) => respond({ ok: true, value }),
    (error: unknown) => respond({ ok: false, error: message(error) }),
  );
  return true; // answering asynchronously
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void clearDrafts(tabId);
  void forget(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status === "complete") void loaded(tabId, tab.url);
  else if (change.url) void offerConfirm(tabId).catch(() => undefined);
});
