// @vitest-environment-options { "url": "https://boards.greenhouse.io/acme/jobs/4012345/confirmation" }
/**
 * "I submitted this": only the user's own click sends it, the page can't fake it, and the background
 * records exactly what it attached in that tab and closes the tab only once Tailor says applied.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHECKLIST_ID, TRUST } from "../src/page/checklist";
import { isConfirmationPage } from "../src/page/confirmation";
import { offerConfirm, stopSession } from "../src/page/session";
import { fakeChrome, json, loadBackground, settle, type FakeChrome } from "./fakes";

const trusted = TRUST.check;
afterEach(() => {
  TRUST.check = trusted;
  stopSession();
  document.body.innerHTML = "";
});

const panel = () => document.getElementById(CHECKLIST_ID)?.shadowRoot ?? null;
const button = () =>
  [...(panel()?.querySelectorAll("button") ?? [])].find((b) => /I submitted this|Recording/.test(b.textContent ?? "")) ?? null;
const until = async (check: () => boolean, ms = 1000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
  return check();
};

describe("isConfirmationPage", () => {
  const page = (text: string) => {
    document.body.innerHTML = `<main>${text}</main>`;
    return document;
  };
  it.each([
    ["https://boards.greenhouse.io/acme/jobs/4012345/confirmation", "", true],
    ["https://job-boards.greenhouse.io/acme/jobs/4012345/confirmation/", "", true],
    ["https://boards.greenhouse.io/acme/jobs/4012345", "Thank you for applying", false],
    ["https://jobs.lever.co/acme/0b1c2d3e/thanks", "", true],
    ["https://jobs.lever.co/acme/0b1c2d3e/apply", "Thank you for applying", false],
    ["https://jobs.ashbyhq.com/acme/9f8e/application", "Your application was submitted", true],
    ["https://jobs.ashbyhq.com/acme/9f8e/application", "Submit application", false],
    ["https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Analyst_R123/apply", "Application Submitted", true],
    ["https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Analyst_R123/apply", "My Information", false],
    ["https://careers.example.com/thanks", "Thank you for applying", false], // not a known system
    ["http://boards.greenhouse.io/acme/jobs/1/confirmation", "", false],
    ["not a url", "", false],
  ])("%s with %j -> %s", (url, text, expected) => {
    expect(isConfirmationPage(url, page(text))).toBe(expected);
  });
});

describe("the checklist's button", () => {
  let sendMessage: ReturnType<typeof vi.fn<(_: unknown) => Promise<{ ok: boolean; value?: string; error?: string }>>>;
  // The content script's own copy, loaded fresh with it below.
  let trust: typeof TRUST;

  beforeEach(async () => {
    sendMessage = vi.fn(async (_: unknown) => ({ ok: true, value: "Analyst at Acme" }));
    (globalThis as { chrome?: unknown }).chrome = { runtime: { sendMessage } };
    delete (globalThis as { __tailor?: unknown }).__tailor;
    vi.resetModules();
    await import("../src/content/main");
    ({ TRUST: trust } = await import("../src/page/checklist"));
    document.body.innerHTML = "<main><h1>Thank you for applying</h1></main>";
    const { offerConfirm: offer } = await import("../src/page/session");
    globalThis.__tailor!.offerConfirm = () => offer(document, "p_", {
      shown: () => true,
      send: async () => {
        const reply = await sendMessage({ type: "confirmSubmitted" });
        return reply.ok ? null : (reply.error ?? "Unable to confirm.");
      },
    }, () => undefined);
  });

  it("shows on a confirmation page, and a real click sends only the message's type", async () => {
    expect(globalThis.__tailor!.offerConfirm()).toBe(true);
    trust.check = () => true;
    button()!.click();
    expect(await until(() => /Recorded as applied/.test(panel()?.textContent ?? ""))).toBe(true);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith({ type: "confirmSubmitted" });
  });

  it("ignores a page script's click and its synthetic events", async () => {
    globalThis.__tailor!.offerConfirm();
    button()!.click();
    button()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("ignores a page's postMessage look-alikes", async () => {
    globalThis.__tailor!.offerConfirm();
    window.postMessage({ type: "confirmSubmitted" }, "*");
    window.dispatchEvent(new MessageEvent("message", { data: { type: "confirmSubmitted", attemptId: "a_x" } }));
    await new Promise((r) => setTimeout(r, 20));
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("shows Tailor's error and keeps the button", async () => {
    sendMessage.mockResolvedValueOnce({ ok: false, error: "the documents attached in this tab are not the current generation" });
    globalThis.__tailor!.offerConfirm();
    trust.check = () => true;
    button()!.click();
    expect(await until(() => !!panel()?.querySelector("[role=alert]"))).toBe(true);
    expect(panel()!.querySelector("[role=alert]")!.textContent).toMatch(/not the current generation/);
    expect(button()!.textContent).toBe("I submitted this");
  });

  it("isn't offered where the page doesn't say the application went in", () => {
    const shown = vi.fn(() => false);
    expect(offerConfirm(document, "p_", { shown, send: vi.fn() }, () => undefined)).toBe(false);
    expect(panel()).toBeNull();
  });
});

// -- the background ---------------------------------------------------------------------------------

const RECEIPT = "https://boards.greenhouse.io/acme/jobs/4012345/confirmation";
const ATTACHED = {
  documentId: "doc-7",
  reviewToken: "e".repeat(64),
  url: "https://boards.greenhouse.io/acme/jobs/4012345",
  expected: { resume: { filename: "R.pdf", sha256: "f".repeat(64), bytes: 1 } },
  attemptId: "a_" + "2".repeat(32),
  generation: 3,
  manifest_sha256: "e".repeat(64),
  company: "Acme",
  role: "Analyst",
};
const CONFIRM = `/api/ext/attempts/${ATTACHED.attemptId}/confirm`;

describe("background confirm", () => {
  let chrome: FakeChrome;
  let reply: () => Response;

  beforeEach(async () => {
    reply = () => json({ attempt: { state: "applied" }, record: { id: "2026-12-17_acme_analyst" } });
    chrome = fakeChrome((path) => (path === CONFIRM ? reply() : json({ detail: "not found" }, 404)));
    await loadBackground();
    chrome.session["attached:7"] = { ...ATTACHED };
    chrome.page.present = true;
    chrome.page.hasReceipt.mockReturnValue(true);
    chrome.navigate(7, RECEIPT);
  });

  it("confirms what was attached in the tab, ignoring the message's own fields, then closes the tab", async () => {
    const answer = await chrome.fromPage(7, { type: "confirmSubmitted", attemptId: "a_" + "9".repeat(32), generation: 1 });
    expect(answer).toEqual({ ok: true, value: "Analyst at Acme" });
    expect(chrome.fetched()).toEqual([CONFIRM]);
    expect(chrome.sent[CONFIRM]).toEqual({
      generation: 3, manifest_sha256: ATTACHED.manifest_sha256, decision: "submitted",
      url: ATTACHED.url, document_id: "doc-7", review_token: ATTACHED.reviewToken,
    });
    expect(chrome.removed).toHaveBeenCalledTimes(1);
    expect(chrome.removed).toHaveBeenCalledWith(7);
    expect(chrome.session["attached:7"]).toBeUndefined();
  });

  it("confirms from the popup the same way", async () => {
    expect(await chrome.fromPopup({ type: "confirm", tabId: 7, documentId: "doc-7" })).toEqual({ ok: true, value: "Analyst at Acme" });
    expect(chrome.removed).toHaveBeenCalledWith(7);
  });

  it.each([
    ["restaged since it was attached", () => json({ detail: "the documents attached in this tab are not the current generation" }, 409)],
    ["storage failed", () => json({ detail: "local storage operation failed; inspect this attempt before retrying" }, 503)],
    ["confirmed but not yet archived", () => json({ attempt: { state: "confirmed_pending_archive" } })],
  ])("keeps the tab open and says why when %s", async (_, response) => {
    reply = response;
    const answer = (await chrome.fromPage(7, { type: "confirmSubmitted" })) as { ok: boolean; error: string };
    expect(answer.ok).toBe(false);
    expect(answer.error).toBeTruthy();
    expect(chrome.removed).not.toHaveBeenCalled();
    expect(chrome.session["attached:7"]).toEqual(ATTACHED); // still confirmable once fixed
  });

  it("asks nothing for a tab Tailor attached nothing in", async () => {
    const answer = (await chrome.fromPage(8, { type: "confirmSubmitted" })) as { ok: boolean };
    expect(answer.ok).toBe(false);
    expect(chrome.fetched()).toEqual([]);
    expect(chrome.removed).not.toHaveBeenCalled();
  });

  it("ignores messages from anything but this extension", async () => {
    expect(await chrome.fromPage(7, { type: "confirmSubmitted" }, "some-other-extension")).toBeUndefined();
    await settle();
    expect(chrome.fetched()).toEqual([]);
    expect(chrome.removed).not.toHaveBeenCalled();
  });

  it("offers the button when a page loads in a tab with attached files", async () => {
    chrome.load(7, "https://boards.greenhouse.io/acme/jobs/4012345/confirmation");
    expect(await until(() => chrome.page.offerConfirm.mock.calls.length === 1)).toBe(true);
    chrome.load(8, "https://boards.greenhouse.io/acme/jobs/4012345/confirmation");
    await settle();
    expect(chrome.page.offerConfirm).toHaveBeenCalledTimes(1);
  });

  it("refuses a later document and keeps the tab open after a navigation during confirmation", async () => {
    chrome.navigate(7, RECEIPT, "fresh");
    expect(await chrome.fromPopup({ type: "confirm", tabId: 7, documentId: "doc-7" })).toMatchObject({ ok: false });
    expect(chrome.fetched()).toEqual([]);
    chrome.navigate(7, RECEIPT, "doc-7");
    reply = () => {
      chrome.navigate(7, "https://boards.greenhouse.io/acme/jobs/9999", "later");
      return json({ attempt: { state: "applied" } });
    };
    expect(await chrome.fromPopup({ type: "confirm", tabId: 7, documentId: "doc-7" })).toMatchObject({ ok: true });
    expect(chrome.removed).not.toHaveBeenCalled();
  });

  it("refuses when the reviewed document has no receipt", async () => {
    chrome.page.hasReceipt.mockReturnValue(false);
    expect(await chrome.fromPopup({ type: "confirm", tabId: 7, documentId: "doc-7" })).toMatchObject({ ok: false });
    expect(chrome.fetched()).toEqual([]);
  });

  it("forgets a tab's files when the tab closes", async () => {
    await chrome.fromPage(7, { type: "stopFollowing" });
    await (globalThis as unknown as { chrome: { tabs: { remove: (id: number) => Promise<void> } } }).chrome.tabs.remove(7);
    await settle();
    expect(chrome.session["attached:7"]).toBeUndefined();
    expect(chrome.session["stopped:7"]).toBeUndefined();
  });
});
