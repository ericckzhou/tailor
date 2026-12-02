import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasNewWork, QUIET } from "../src/page/autofill";
import { CHECKLIST_ID } from "../src/page/checklist";
import { WAIT } from "../src/page/dom";
import { collectFields } from "../src/page/fields";
import { fillForm, type FillData } from "../src/page/fill";
import { startSession, stopSession, TICK } from "../src/page/session";

const DATA: FillData = {
  answers: { first_name: "Alex", last_name: "Example", email: "alex@example.com", city: "Toronto" },
  custom: [],
  files: {},
};

// Two steps of a Workday-like form: the page redraws the step in place, no reload.
const STEP_ONE = `
  <h2>My Information</h2>
  <label for="fn">First Name *</label><input id="fn" required>
  <label for="ln">Last Name *</label><input id="ln" required>
  <label for="fav">Favourite colour *</label><input id="fav" required>`;
const STEP_TWO = `
  <h2>Contact</h2>
  <label for="em">Email</label><input id="em" type="email">
  <label for="ci">City</label><input id="ci">`;

const saved = { wait: { ...WAIT }, quiet: { ...QUIET }, tick: { ...TICK } };
beforeEach(() => {
  Object.assign(WAIT, { open: 100, settle: 5, poll: 2 });
  Object.assign(QUIET, { still: 20, most: 200 });
  Object.assign(TICK, { ms: 5 });
  document.body.innerHTML = "";
});
afterEach(() => {
  stopSession();
  Object.assign(WAIT, saved.wait);
  Object.assign(QUIET, saved.quiet);
  Object.assign(TICK, saved.tick);
});

const step = (html: string) => {
  const main = document.getElementById("step") ?? document.body.appendChild(document.createElement("main"));
  main.id = "step";
  main.innerHTML = html;
};
const value = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
const panel = () => document.getElementById(CHECKLIST_ID)?.shadowRoot ?? null;
const panelText = () => panel()?.textContent ?? "";
const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean, ms = 1000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await wait(5);
  return check();
};
const type = (id: string, text: string) => {
  const input = document.getElementById(id) as HTMLInputElement;
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

describe("fillForm with a seen set", () => {
  it("skips fields tried before, so a box the user emptied stays empty", async () => {
    step(STEP_ONE);
    const seen = new WeakSet<Element>();
    await fillForm(document, "example.com", DATA, { seen });
    expect(value("fn")).toBe("Alex");
    type("fn", "");
    const again = await fillForm(document, "example.com", DATA, { seen });
    expect(value("fn")).toBe("");
    expect(again.filled).toEqual([]);
    expect(hasNewWork(document, DATA, seen, "f")).toBe(false);
  });

  it("counts a field that shows up later as new work", async () => {
    step(STEP_ONE);
    const seen = new WeakSet<Element>();
    await fillForm(document, "example.com", DATA, { seen });
    document.getElementById("step")!.insertAdjacentHTML("beforeend", `<label for="em">Email</label><input id="em">`);
    expect(hasNewWork(document, DATA, seen, "f")).toBe(true);
  });
});

describe("startSession", () => {
  it("fills this step and lists what is left on the page", async () => {
    step(STEP_ONE);
    const report = await startSession(document, DATA, { prefix: "t", follow: false });
    expect(report.filled.map((f) => f.key)).toEqual(["first_name", "last_name"]);
    expect(panelText()).toContain("Filled 2 fields");
    expect(panelText()).toContain("Left for you: 1 of 1");
    expect(panelText()).toContain("Favourite colour");
    expect(panelText()).toContain("required");
  });

  it("ticks an item off once the user answers it", async () => {
    step(STEP_ONE);
    await startSession(document, DATA, { prefix: "t", follow: false });
    type("fav", "Blue");
    expect(await until(() => panelText().includes("All answered"))).toBe(true);
    expect(panel()!.querySelector("li.done")).not.toBeNull();
  });

  it("jumps to a field when its item is pressed", async () => {
    step(STEP_ONE);
    await startSession(document, DATA, { prefix: "t", follow: false });
    panel()!.querySelector<HTMLButtonElement>("button.item")!.click();
    expect(document.activeElement?.id).toBe("fav");
  });

  it("fills the next step when the page draws it, and drops the old step's items", async () => {
    step(STEP_ONE);
    await startSession(document, DATA, { prefix: "t", follow: true });
    expect(panelText()).toContain("Favourite colour");
    step(STEP_TWO);
    expect(await until(() => value("em") === "alex@example.com")).toBe(true);
    expect(value("ci")).toBe("Toronto");
    expect(await until(() => !panelText().includes("Favourite colour"))).toBe(true);
    expect(panelText()).toContain("Watching for the next step");
  });

  it("never refills a field the user emptied while it watches", async () => {
    step(STEP_ONE);
    await startSession(document, DATA, { prefix: "t", follow: true });
    type("fn", "");
    document.getElementById("step")!.append(document.createElement("div")); // the page changes
    await wait(QUIET.still * 4);
    expect(value("fn")).toBe("");
  });

  it("fills a follow-up question the user's answer reveals", async () => {
    step(`${STEP_ONE}<label><input type="checkbox" id="more"> Add contact details</label>`);
    document.getElementById("more")!.addEventListener("change", () =>
      document.getElementById("step")!.insertAdjacentHTML("beforeend", `<label for="em">Email</label><input id="em">`),
    );
    await startSession(document, DATA, { prefix: "t", follow: true });
    (document.getElementById("more") as HTMLInputElement).click();
    expect(await until(() => value("em") === "alex@example.com")).toBe(true);
  });

  it("waits while the user has a dropdown open, then fills once it closes", async () => {
    step(STEP_ONE);
    await startSession(document, DATA, { prefix: "t", follow: true });
    document.body.insertAdjacentHTML("afterbegin", `<button id="dd" aria-haspopup="listbox" aria-expanded="true">Pick</button>`);
    document.getElementById("step")!.insertAdjacentHTML("beforeend", `<label for="em">Email</label><input id="em">`);
    await wait(QUIET.still * 4);
    expect(value("em")).toBe("");
    document.getElementById("dd")!.setAttribute("aria-expanded", "false");
    document.body.append(document.createElement("div")); // closing a list redraws part of the page
    expect(await until(() => value("em") === "alex@example.com")).toBe(true);
  });

  it("stops watching and removes the checklist when the user presses Stop", async () => {
    step(STEP_ONE);
    const onStop = vi.fn();
    await startSession(document, DATA, { prefix: "t", follow: true, onStop });
    const stop = Array.from(panel()!.querySelectorAll("button")).find((b) => b.textContent === "Stop filling")!;
    stop.click();
    expect(onStop).toHaveBeenCalledOnce();
    expect(document.getElementById(CHECKLIST_ID)).toBeNull();
    step(STEP_TWO);
    await wait(QUIET.still * 4);
    expect(value("em")).toBe("");
  });

  it("leaves later steps alone when not asked to follow", async () => {
    step(STEP_ONE);
    await startSession(document, DATA, { prefix: "t", follow: false });
    expect(panel()!.textContent).toContain("Close");
    step(STEP_TWO);
    await wait(QUIET.still * 4);
    expect(value("em")).toBe("");
  });

  it("replaces an earlier session rather than running two", async () => {
    step(STEP_ONE);
    await startSession(document, DATA, { prefix: "t", follow: true });
    await startSession(document, DATA, { prefix: "t", follow: true });
    expect(document.querySelectorAll(`#${CHECKLIST_ID}`)).toHaveLength(1);
  });

  it("shows no panel on a page with nothing to fill until a step with fields appears", async () => {
    step(`<h2>Start your application</h2><a href="#">Apply manually</a>`);
    await startSession(document, DATA, { prefix: "t", follow: true });
    expect(document.getElementById(CHECKLIST_ID)).toBeNull();
    step(STEP_TWO);
    expect(await until(() => value("em") === "alex@example.com")).toBe(true);
    expect(await until(() => panelText().includes("Filled 2 fields"))).toBe(true);
  });

  it("keeps the panel's buttons in place while the page changes around it", async () => {
    step(STEP_ONE);
    await startSession(document, DATA, { prefix: "t", follow: false });
    const item = panel()!.querySelector("button.item");
    document.body.append(document.createElement("div"));
    await wait(TICK.ms * 6);
    expect(panel()!.querySelector("button.item")).toBe(item);
  });

  it("keeps the panel out of the fields it reads", async () => {
    step(STEP_ONE);
    await startSession(document, DATA, { prefix: "t", follow: true });
    expect(collectFields(document, "t").map((f) => f.label)).toEqual(["First Name", "Last Name", "Favourite colour"]);
  });
});
