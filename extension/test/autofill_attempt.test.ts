/**
 * Auto-fill for a staged application, in the page: files first, then a quiet wait while the site reads
 * the resume, then only the fields still empty. And when the background starts it at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ATTACH_QUIET, isApplicationForm, QUIET } from "../src/page/autofill";
import { WAIT } from "../src/page/dom";
import type { FillData, SetFiles } from "../src/page/fill";
import { armAutoFill, stopSession, TICK } from "../src/page/session";
import { fakeChrome, json, loadBackground, settle, type FakeChrome } from "./fakes";

const DATA: FillData = {
  answers: { first_name: "Alex", last_name: "Example", full_name: "Alex Example", email: "alex@example.com" },
  custom: [],
  files: {
    resume: { name: "Alex-Example-Resume-Acme.pdf", base64: btoa("%PDF-1.5 r") },
    cover_letter: { name: "Alex-Example-Cover-Letter-Acme.pdf", base64: btoa("%PDF-1.5 l") },
  },
};

// The application forms of four tracking systems, as their adapters know them.
const FORMS = {
  "boards.greenhouse.io": `
    <label for="first_name">First Name</label><input id="first_name">
    <label for="email">Email</label><input id="email">
    <label for="resume">Resume/CV</label><input type="file" id="resume">
    <button type="submit">Submit application</button>`,
  "jobs.lever.co": `
    <label>Full name <input name="name"></label>
    <label>Email <input name="email"></label>
    <label>Resume <input type="file" name="resume"></label>
    <button type="submit">Submit application</button>`,
  "jobs.ashbyhq.com": `
    <label for="_systemfield_name">Name</label><input id="_systemfield_name" name="_systemfield_name">
    <label for="_systemfield_email">Email</label><input id="_systemfield_email" name="_systemfield_email">
    <label for="_systemfield_resume">Resume</label><input type="file" id="_systemfield_resume">
    <button type="submit">Submit Application</button>`,
};
const EMAIL: Record<string, string> = {
  "boards.greenhouse.io": "#email",
  "jobs.lever.co": "input[name=email]",
  "jobs.ashbyhq.com": "#_systemfield_email",
};

const saved = { wait: { ...WAIT }, quiet: { ...QUIET }, tick: { ...TICK }, attach: { ...ATTACH_QUIET } };
beforeEach(() => {
  Object.assign(WAIT, { open: 100, settle: 5, poll: 2 });
  Object.assign(QUIET, { still: 20, most: 200 });
  Object.assign(TICK, { ms: 5 });
  Object.assign(ATTACH_QUIET, { quietMs: 40, maxMs: 400 });
  document.body.innerHTML = "";
});
afterEach(() => {
  stopSession();
  Object.assign(WAIT, saved.wait);
  Object.assign(QUIET, saved.quiet);
  Object.assign(TICK, saved.tick);
  Object.assign(ATTACH_QUIET, saved.attach);
});

const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await wait(5);
  return check();
};

/** A file setter that stands in for the browser's (jsdom has no DataTransfer), logging what went on when. */
function recorder() {
  const log: { what: string; at: number }[] = [];
  const setFiles: SetFiles = (input, files) => {
    Object.defineProperty(input, "files", { value: files, configurable: true });
    log.push({ what: `attach ${input.id || input.name}`, at: Date.now() });
  };
  document.addEventListener("input", (e) => {
    const el = e.target as HTMLInputElement;
    if (el.type !== "file") log.push({ what: `fill ${el.id || el.name}`, at: Date.now() });
  }, true);
  return { log, setFiles };
}

function arm(host: string, setFiles: SetFiles, onAttached = vi.fn()) {
  armAutoFill(document, DATA, { prefix: "t_", follow: true, host, setFiles, onAttached });
  return onAttached;
}

describe("armAutoFill on an application form", () => {
  it.each(Object.keys(FORMS))("attaches the resume on %s before any text field is filled", async (host) => {
    document.body.innerHTML = `<form>${FORMS[host as keyof typeof FORMS]}</form>`;
    const { log, setFiles } = recorder();
    const attached = arm(host, setFiles);
    expect(await until(() => log.some((l) => l.what.startsWith("fill")))).toBe(true);
    expect(log[0]!.what).toMatch(/^attach /);
    expect(log.filter((l) => l.what.startsWith("attach"))).toHaveLength(1);
    expect(attached).toHaveBeenCalledTimes(1);
    expect((document.querySelector(EMAIL[host]!) as HTMLInputElement).value).toBe("alex@example.com");
  });

  it("waits for the page to settle after attaching, then leaves what the site's parser filled", async () => {
    document.body.innerHTML = `<form>${FORMS["boards.greenhouse.io"]}</form>`;
    const { log, setFiles } = recorder();
    const email = document.getElementById("email") as HTMLInputElement;
    let lastChange = 0;
    // The site reads the resume and fills from it, in two bursts.
    const parsing: SetFiles = (input, files) => {
      setFiles(input, files);
      setTimeout(() => {
        email.value = "parsed@resume.example";
        email.setAttribute("data-parsed", "1");
      }, 10);
      setTimeout(() => {
        document.body.append(document.createElement("div"));
        lastChange = Date.now();
      }, 25);
    };
    arm("boards.greenhouse.io", parsing);
    expect(await until(() => log.some((l) => l.what === "fill first_name"))).toBe(true);
    const firstFill = log.find((l) => l.what.startsWith("fill"))!.at;
    expect(firstFill - lastChange).toBeGreaterThanOrEqual(ATTACH_QUIET.quietMs - 5);
    expect(email.value).toBe("parsed@resume.example");
    expect(log.some((l) => l.what === "fill email")).toBe(false);
  });

  it("stops waiting at the cap when the page never settles", async () => {
    Object.assign(ATTACH_QUIET, { quietMs: 60, maxMs: 120 });
    document.body.innerHTML = `<form>${FORMS["jobs.lever.co"]}</form>`;
    const { log, setFiles } = recorder();
    const busy = setInterval(() => document.body.append(document.createElement("span")), 10);
    const started = Date.now();
    arm("jobs.lever.co", setFiles);
    expect(await until(() => log.some((l) => l.what.startsWith("fill")))).toBe(true);
    clearInterval(busy);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("never changes what the user typed", async () => {
    document.body.innerHTML = `<form>${FORMS["boards.greenhouse.io"]}</form>`;
    (document.getElementById("first_name") as HTMLInputElement).value = "Al";
    const { log, setFiles } = recorder();
    arm("boards.greenhouse.io", setFiles);
    expect(await until(() => log.some((l) => l.what === "fill email"))).toBe(true);
    expect((document.getElementById("first_name") as HTMLInputElement).value).toBe("Al");
  });

  it("leaves a resume the user already uploaded", async () => {
    document.body.innerHTML = `<form>${FORMS["boards.greenhouse.io"]}</form>`;
    const input = document.getElementById("resume") as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [new File(["x"], "mine.pdf")], configurable: true });
    const { log, setFiles } = recorder();
    const attached = arm("boards.greenhouse.io", setFiles);
    expect(await until(() => log.some((l) => l.what === "fill email"))).toBe(true);
    expect(log.some((l) => l.what.startsWith("attach"))).toBe(false);
    expect(attached).not.toHaveBeenCalled();
  });

  it("does nothing on a posting page that has no form", async () => {
    document.body.innerHTML = `<h1>Backend Developer</h1><p>About the job</p><a href="/apply">Apply</a>`;
    const { log, setFiles } = recorder();
    const attached = arm("jobs.lever.co", setFiles);
    document.body.append(document.createElement("p")); // the page keeps changing, still no form
    await wait(80);
    expect(log).toEqual([]);
    expect(attached).not.toHaveBeenCalled();
  });

  it("fills Workday's step with the upload once it appears, files first", async () => {
    const host = "acme.wd5.myworkdayjobs.com";
    document.body.innerHTML = `<main id="step"><h2>Start Your Application</h2><a href="#">Apply Manually</a></main>`;
    const { log, setFiles } = recorder();
    const attached = arm(host, setFiles);
    await wait(40);
    expect(log).toEqual([]);
    document.getElementById("step")!.innerHTML = `
      <h2>My Experience</h2>
      <input type="file" id="wd-file" data-automation-id="file-upload-input-ref">
      <label for="wd-email">Email</label><input id="wd-email" data-automation-id="email">`;
    expect(await until(() => log.some((l) => l.what === "fill wd-email"))).toBe(true);
    expect(log[0]!.what).toBe("attach wd-file");
    expect(attached).toHaveBeenCalledTimes(1);
  });

  it("is cancelled by Stop while it waits", async () => {
    document.body.innerHTML = `<form>${FORMS["boards.greenhouse.io"]}</form>`;
    const { log, setFiles } = recorder();
    arm("boards.greenhouse.io", setFiles);
    stopSession(); // before the quiet wait ends
    await wait(150);
    expect(log.map((l) => l.what)).toEqual(["attach resume"]);
  });

  it("never clicks a button and never submits", async () => {
    const click = vi.spyOn(HTMLElement.prototype, "click");
    const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => undefined);
    const requestSubmit = vi.spyOn(HTMLFormElement.prototype, "requestSubmit").mockImplementation(() => undefined);
    for (const [host, html] of Object.entries(FORMS)) {
      document.body.innerHTML = `<form>${html}</form>`;
      const { log, setFiles } = recorder();
      arm(host, setFiles);
      expect(await until(() => log.some((l) => l.what.startsWith("fill")))).toBe(true);
      await wait(60);
      stopSession();
    }
    const pressed = click.mock.contexts.filter(
      (el) => el instanceof HTMLButtonElement || (el instanceof HTMLInputElement && /^(submit|button|image)$/.test(el.type)),
    );
    expect(pressed).toEqual([]);
    expect(submit).not.toHaveBeenCalled();
    expect(requestSubmit).not.toHaveBeenCalled();
  });
});

describe("isApplicationForm", () => {
  it("is true only where the tracking system shows its resume upload", () => {
    document.body.innerHTML = FORMS["boards.greenhouse.io"];
    expect(isApplicationForm(document, "boards.greenhouse.io")).toBe(true);
    expect(isApplicationForm(document, "example.com")).toBe(false); // no adapter: never auto
    document.body.innerHTML = `<input type="file" name="attachment"><input name="email">`;
    expect(isApplicationForm(document, "jobs.lever.co")).toBe(false);
  });
});

// -- the background: when auto-fill starts -------------------------------------------------------

const ATTEMPT = { id: "a_" + "1".repeat(32), generation: 2, manifest_sha256: "f".repeat(64) };
const MATCH = { ...ATTEMPT, company: "Acme", role: "Analyst", has_letter: false };
const STAGED = {
  ...ATTEMPT,
  state: "staged",
  manifest: { company: "Acme", role: "Analyst", job_url: null, date: "2026-12-17", resume: { filename: "R.pdf" }, letter: null },
};
const FORM_URL = "https://boards.greenhouse.io/acme/jobs/4012345";

describe("background auto-fill", () => {
  let chrome: FakeChrome;
  let match: unknown;

  beforeEach(async () => {
    match = MATCH;
    chrome = fakeChrome((path) => {
      if (path.startsWith("/api/ext/attempts/match")) return json({ match });
      if (path === "/api/ext/attempts") return json({ attempts: [STAGED] });
      if (path.endsWith("/resume.pdf")) return new Response("%PDF-1.5 r");
      if (path === "/api/ext/answers") return json({ answers: {}, custom: [], work_rights: [], employers: [] });
      if (path === "/api/ext/history") return json({ jobs: [], schools: [], skills: [] });
      return json({ detail: "not found" }, 404);
    });
    chrome.local.autoFill = true;
    await loadBackground();
  });

  const autoFills = () => chrome.page.autoFill.mock.calls;

  it("hands the page the exact generation's files when one staged job matches", async () => {
    chrome.load(5, FORM_URL);
    expect(await until(() => autoFills().length === 1)).toBe(true);
    const data = autoFills()[0]![0] as FillData;
    expect(data.files.resume?.name).toBe("R.pdf");
    expect(chrome.fetched()).toContain(`/api/ext/attempts/${ATTEMPT.id}/generations/2/resume.pdf`);
    // Bound to the tab only once the page says the files went on.
    expect(chrome.session["attached:5"]).toBeUndefined();
    const sessionId = autoFills()[0]![2];
    await chrome.fromPage(5, { type: "attached", names: ["R.pdf"], sessionId }, "tailor-ext", 1);
    expect(chrome.session["attached:5"]).toBeUndefined();
    await chrome.fromPage(5, { type: "attached", names: ["Different.pdf"], sessionId });
    expect(chrome.session["attached:5"]).toBeUndefined();
    await chrome.fromPage(5, { type: "attached", names: ["R.pdf"], sessionId });
    expect(chrome.session["attached:5"]).toMatchObject({ documentId: "doc-5", attemptId: ATTEMPT.id, generation: 2 });
  });

  it("does nothing when no staged job is exactly this page's", async () => {
    match = null;
    chrome.load(5, FORM_URL);
    await settle();
    expect(autoFills()).toEqual([]);
    expect(chrome.fetched().some((p) => p.endsWith(".pdf"))).toBe(false);
  });

  it("does nothing off the manifest's job sites, without even asking Tailor", async () => {
    for (const url of ["https://careers.example.com/jobs/1", "http://boards.greenhouse.io/acme/jobs/1", "http://127.0.0.1:8417/"]) {
      chrome.load(5, url);
    }
    await settle();
    expect(autoFills()).toEqual([]);
    expect(chrome.fetched()).toEqual([]);
  });

  it("does nothing when auto-fill is off in Options", async () => {
    chrome.local.autoFill = false;
    chrome.load(5, FORM_URL);
    await settle();
    expect(autoFills()).toEqual([]);
  });

  it("does nothing in a tab where the user pressed Stop", async () => {
    await chrome.fromPage(5, { type: "stopFollowing" });
    chrome.load(5, FORM_URL);
    await settle();
    expect(autoFills()).toEqual([]);
  });

  it("fills a generation once per tab", async () => {
    chrome.load(5, FORM_URL);
    expect(await until(() => autoFills().length === 1)).toBe(true);
    await chrome.fromPage(5, { type: "attached", names: ["R.pdf"], sessionId: autoFills()[0]![2] });
    chrome.page.present = false; // a fresh page load
    chrome.load(5, FORM_URL);
    await settle();
    expect(autoFills()).toHaveLength(1);
  });

  it("ignores a page's 'attached' when nothing was offered to that tab", async () => {
    await chrome.fromPage(9, { type: "attached" });
    expect(chrome.session["attached:9"]).toBeUndefined();
  });
});
