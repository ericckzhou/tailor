/** The popup's screening-question drafts: offer them, show them, and let the user edit, fill and keep each one. */
import type { DraftJob, TabReport } from "./messages";
import { isScreeningQuestion, problems, type DraftItem, type DraftState } from "./page/screening";
import { $, ask, busy, showError } from "./popupKit";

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
    "The AI sees these questions, the questions you starred (not your answers), the job's posting and your resume's experience, never your name or contact details. Every claim is checked against your resume.",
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

/** One line on where a draft stands: in the form, left for the user, or why it wasn't put in. */
function status(item: DraftItem): HTMLElement {
  const line = (className: string, text: string) => {
    const node = el("p", `status ${className}`, text);
    node.title = text;
    return node;
  };
  if (!item.text.trim()) return line("hint", item.reason ? `Left for you: ${item.reason}` : "Left for you.");
  if (item.filled) return line("ok", item.savedQuestion && item.kept ? "Your starred answer is in the form." : "In the form. Read it there before you send.");
  if (item.note) return line("hint", item.note);
  if (!item.check.ok) {
    const [first, ...rest] = problems(item.check);
    return line("error", `Not put in: ${first}${rest.length ? ` (and ${rest.length} more)` : ""}`);
  }
  if (item.maxLength && item.text.length > item.maxLength) {
    return line("error", `Not put in: ${item.text.length} characters, and the box takes ${item.maxLength}.`);
  }
  if (item.savedQuestion) return line("hint", `Your starred answer to "${item.savedQuestion}". Check it fits, then put it in.`);
  return line("hint", "Not in the form yet.");
}

/** A starred answer is the default for its question: forms asking it, in any words, get this text. */
function starLabel(item: DraftItem): string {
  return item.kept ? "★ Starred default" : "☆ Star as default";
}

function draftRow(tabId: number, item: DraftItem): HTMLElement {
  const row = el("div", "draft-row");
  const question = el("p", "question", item.question);
  question.title = item.question;
  row.append(question, status(item));
  if (!item.text.trim()) return row;

  const actions = el("div", "actions");
  const tooLong = !!item.maxLength && item.text.length > item.maxLength;
  if (!item.filled && !tooLong) {
    const fill = button(item.check.ok ? "Put in form" : "Put in anyway", "link");
    fill.addEventListener("click", () =>
      busy(fill, "Putting in…", async () => {
        showDrafts(tabId, await ask<DraftState>({ type: "fillDraft", tabId, id: item.id, text: item.text }));
      }),
    );
    actions.append(fill);
  }
  const star = button(starLabel(item), "link");
  star.setAttribute("aria-pressed", String(item.kept));
  star.title = item.kept ? "Stop using this answer by default" : "Save this answer, as it reads in the form now, as the default for this question";
  star.addEventListener("click", () =>
    busy(star, item.kept ? "Un-starring…" : "Starring…", async () => {
      const type = item.kept ? "unstarDraft" : "keepDraft";
      showDrafts(tabId, await ask<DraftState>({ type, tabId, id: item.id }));
    }),
  );
  actions.append(star);
  row.append(actions);
  return row;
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
    body.push(el("p", "hint", `${about} Answers that pass the check are in the form, outlined in blue.`));
    body.push(...state.items.map((item) => draftRow(tabId, item)));
  }
  box.replaceChildren(heading, ...body);
  box.hidden = false;
}

/** On opening the popup: bring back drafts made earlier on this page. */
export async function restoreDrafts(tabId: number): Promise<void> {
  showDrafts(tabId, await ask<DraftState | null>({ type: "drafts", tabId }));
}
