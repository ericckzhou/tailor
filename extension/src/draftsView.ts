/** The popup's screening-question drafts: offer them, show them, and let the user edit, fill and keep each one. */
import type { DraftJob, TabReport } from "./messages";
import { isScreeningQuestion, problems, type DraftItem, type DraftState } from "./page/screening";
import { $, ask, busy, showError } from "./popupKit";

const BANK_LIMIT = 2000; // the longest answer the answer bank keeps
const POLL_MS = 2000;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(label: string, className = ""): HTMLButtonElement {
  const node = el("button", className, label);
  node.type = "button";
  return node;
}

/** The "Draft answers" button under a fill report, when some fields left over are questions to write. */
export function draftOffer(tabId: number, left: TabReport["left"], job: () => DraftJob): HTMLElement[] {
  const questions = left.filter(isScreeningQuestion);
  if (!questions.length) return [];
  const start = button(`Draft answers to ${questions.length} question${questions.length === 1 ? "" : "s"}`, "primary");
  const note = el(
    "p",
    "hint",
    "The AI sees these questions, the job's posting and your resume's experience, never your name, contact details or saved answers. Every claim is checked against your resume.",
  );
  start.addEventListener("click", () =>
    busy(start, "Drafting…", async () => {
      const wanted = job();
      showDrafts(tabId, { url: "", started: Date.now(), status: "drafting", error: "", ...wanted, usedPosting: false, items: [] }, false);
      try {
        showDrafts(tabId, await ask<DraftState>({ type: "draft", tabId, fields: left, job: wanted }));
      } catch (error) {
        showDrafts(tabId, null);
        throw error;
      }
    }),
  );
  return [start, note];
}

function checkLine(item: DraftItem): HTMLElement {
  if (!item.text.trim()) {
    return el("p", "hint", item.reason ? `Left for you: ${item.reason}` : "Write your own answer here.");
  }
  if (item.check.ok) return el("p", "ok check", "Every claim is backed by the experience it cites.");
  const box = el("div", "check");
  box.append(el("p", "error", "Not backed by your resume:"));
  const list = el("ul", "error");
  problems(item.check).forEach((text) => list.append(el("li", "", text)));
  box.append(list);
  return box;
}

function counter(text: string, maxLength: number | null): HTMLElement {
  const limit = maxLength ?? BANK_LIMIT;
  const node = el("span", text.length > limit ? "count over" : "count", `${text.length}/${limit}`);
  if (text.length > limit) node.title = maxLength ? "Longer than this field allows" : "Too long to save to your answers";
  return node;
}

function draftCard(tabId: number, item: DraftItem): HTMLElement {
  const card = el("div", "draft");
  const head = el("p", "question");
  const label = el("span", "", item.question);
  let count = counter(item.text, item.maxLength);
  head.append(label, count);

  const area = el("textarea");
  area.rows = item.text.length > 280 ? 7 : 4;
  area.value = item.text;
  area.placeholder = "Your answer";
  area.setAttribute("aria-label", item.question);

  let check = checkLine(item);
  const actions = el("div", "actions");
  const fill = button(item.filled ? "Put in again" : item.check.ok ? "Put in form" : "Put in anyway");
  const keep = button(item.kept ? "Saved to answers" : "Save to my answers");
  actions.append(fill, keep);

  const refresh = (next: DraftItem) => {
    const line = checkLine(next);
    check.replaceWith(line);
    check = line;
    fill.textContent = next.filled ? "Put in again" : next.check.ok || !next.text.trim() ? "Put in form" : "Put in anyway";
    keep.textContent = next.kept ? "Saved to answers" : "Save to my answers";
  };
  const find = (state: DraftState) => state.items.find((i) => i.id === item.id) ?? item;

  area.addEventListener("input", () => {
    const next = counter(area.value, item.maxLength);
    count.replaceWith(next);
    count = next;
  });
  area.addEventListener("change", () => {
    ask<DraftState>({ type: "checkDraft", tabId, id: item.id, text: area.value }).then((s) => refresh(find(s)), showError);
  });
  fill.addEventListener("click", () =>
    busy(fill, "Putting in…", async () => {
      refresh(find(await ask<DraftState>({ type: "fillDraft", tabId, id: item.id, text: area.value })));
    }),
  );
  keep.addEventListener("click", () =>
    busy(keep, "Saving…", async () => {
      refresh(find(await ask<DraftState>({ type: "keepDraft", tabId, id: item.id, text: area.value })));
    }),
  );
  card.append(head, area, check, actions);
  return card;
}

let polling: number | undefined;

/**
 * Show ``state`` in the drafts section. With ``poll``, a state still drafting (started before this popup
 * opened) is looked at again every couple of seconds until it's done.
 */
export function showDrafts(tabId: number, state: DraftState | null, poll = true): void {
  const box = $("drafts");
  window.clearTimeout(polling);
  if (!state) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  const heading = el("div", "drafts-head");
  heading.append(el("h2", "", "Drafted answers"));
  const clear = button("Clear", "link");
  clear.addEventListener("click", () => {
    void ask({ type: "clearDrafts", tabId }).then(() => showDrafts(tabId, null), showError);
  });
  heading.append(clear);

  const body: HTMLElement[] = [];
  if (state.status === "drafting") {
    body.push(el("p", "hint", "Drafting… You can close this popup; the drafts will be here when you open it again."));
    if (poll) {
      polling = window.setTimeout(() => {
        ask<DraftState | null>({ type: "drafts", tabId }).then((next) => showDrafts(tabId, next), showError);
      }, POLL_MS);
    }
  } else if (state.status === "error") {
    body.push(el("p", "error", state.error || "Drafting failed."));
  } else {
    const about = state.usedPosting ? "Drafted from your resume and the job's posting." : "Drafted from your resume only: no posting was found for this job.";
    body.push(el("p", "hint", `${about} Read each one before you send it.`));
    body.push(...state.items.map((item) => draftCard(tabId, item)));
  }
  box.replaceChildren(heading, ...body);
  box.hidden = false;
}

/** On opening the popup: bring back drafts made earlier on this page. */
export async function restoreDrafts(tabId: number): Promise<void> {
  showDrafts(tabId, await ask<DraftState | null>({ type: "drafts", tabId }));
}
