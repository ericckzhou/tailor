/** The background worker: the only part that talks to Tailor, and the only part that touches pages. */
import { ApiError, getBase64, getJson, loadSettings, postJson, type Settings } from "./api";
import type { Application, FillOptions, PageContext, Reply, Request, TabReport } from "./messages";
import type { Answers } from "./page/answers";
import type { FillData, FillReport, FilePayload } from "./page/fill";
import type { Posting } from "./page/posting";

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
  const found = await getJson<{ matches: Application[]; recent: Application[] }>(settings, `/api/ext/applications?${query}`);
  return { title: posting?.title ?? "", company: posting?.company ?? "", ...found };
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

async function answers(settings: Settings): Promise<Answers> {
  const body = await getJson<Answers>(settings, "/api/ext/answers");
  return { answers: body.answers, custom: body.custom };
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
  const total: TabReport = { filled: [], attached: [], kept: 0, left: [] };
  for (const { frameId, value } of reports) {
    if (!value) continue;
    total.filled.push(...value.filled);
    total.attached.push(...value.attached);
    total.kept += value.kept;
    total.left.push(...value.left.map((field) => ({ ...field, frameId })));
  }
  return total;
}

async function fill(settings: Settings, tabId: number, options: FillOptions): Promise<TabReport> {
  const data: FillData = { ...(await answers(settings)), files: await files(settings, options) };
  await inject(tabId);
  return merge(await inFrames(tabId, (d: FillData) => globalThis.__tailor?.fill(d), [data]));
}

/** Ask the AI which saved answer each left field wants (it sees labels, never answers), then fill those. */
async function match(settings: Settings, tabId: number, fields: TabReport["left"]): Promise<TabReport> {
  const asked = fields.filter((f) => f.reason === "unknown" && f.kind !== "file" && f.label);
  if (!asked.length) return { filled: [], attached: [], kept: 0, left: [] };
  const body = { fields: asked.map(({ id, label, kind, options }) => ({ id, label, kind, options: options.slice(0, 50) })) };
  const { matches } = await postJson<{ matches: Record<string, string> }>(settings, "/api/ext/match-fields", body);
  if (!Object.keys(matches).length) return { filled: [], attached: [], kept: 0, left: asked };
  const data: FillData = { ...(await answers(settings)), files: {} };
  const report = merge(
    await inFrames(tabId, (m: Record<string, string>, d: FillData) => globalThis.__tailor?.fillMatched(m, d), [matches, data]),
  );
  // Fields the AI couldn't place stay on the list for the user.
  return { ...report, left: [...report.left, ...asked.filter((f) => !(f.id in matches))] };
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
    case "fill":
      return fill(settings, request.tabId, request.options);
    case "match":
      return match(settings, request.tabId, request.fields);
  }
}

function message(error: unknown): string {
  if (error instanceof Error) {
    if (/Cannot access|cannot be scripted|chrome:\/\//i.test(error.message)) return "Chrome doesn't let extensions work on this page.";
    return error.message;
  }
  return String(error);
}

chrome.runtime.onMessage.addListener((request: Request, sender, respond: (reply: Reply<unknown>) => void) => {
  if (sender.id !== chrome.runtime.id) return false; // only this extension's own popup
  handle(request).then(
    (value) => respond({ ok: true, value }),
    (error: unknown) => respond({ ok: false, error: message(error) }),
  );
  return true; // answering asynchronously
});
