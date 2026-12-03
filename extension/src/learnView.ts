/** The popup's "Save my answers" list: what the user answered on the page, ticked to keep. */
import type { TypedAnswer } from "./page/learn";
import { $, ask, busy } from "./popupKit";

const PREVIEW = 140;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function preview(answer: string): string {
  const line = answer.replace(/\s+/g, " ");
  return line.length > PREVIEW ? `${line.slice(0, PREVIEW - 1)}…` : line;
}

function close(): void {
  const box = $("learned");
  box.hidden = true;
  box.replaceChildren();
}

/**
 * Show what can be saved. Short answers and picks start ticked; paragraphs start unticked, since
 * they are often written for one job ("Why this company?").
 */
export function showTyped(found: TypedAnswer[]): void {
  const box = $("learned");
  const heading = el("div", "drafts-head");
  const dismiss = el("button", "link", "Close");
  dismiss.type = "button";
  dismiss.addEventListener("click", close);
  heading.append(el("h2", "", "Save my answers"), dismiss);
  if (!found.length) {
    box.replaceChildren(heading, el("p", "hint", "No new answers to your own questions on this page. Standard fields like your name are saved already."));
    box.hidden = false;
    return;
  }
  const boxes = found.map((item) => {
    const row = el("div", "draft-row");
    const label = el("label", "check");
    const tick = el("input");
    tick.type = "checkbox";
    tick.checked = !item.long;
    label.append(tick, ` ${item.question}`);
    label.title = item.question;
    const answer = el("p", "status hint", preview(item.answer));
    answer.title = item.answer;
    row.append(label, answer);
    if (item.replaces) row.append(el("p", "status hint", "Replaces your saved answer to this question."));
    return { row, tick, item };
  });
  const save = el("button", "primary", "Save ticked answers");
  save.type = "button";
  save.addEventListener("click", () =>
    busy(save, "Saving…", async () => {
      const picked = boxes.filter((b) => b.tick.checked).map((b) => b.item);
      if (!picked.length) return;
      const count = await ask<number>({ type: "keepTyped", answers: picked });
      box.replaceChildren(heading, el("p", "ok", `Saved ${count} answer${count === 1 ? "" : "s"}. Later forms asking these questions get them filled in.`));
    }),
  );
  box.replaceChildren(
    heading,
    el("p", "hint", "Untick any answer written just for this job. You can edit saved answers under Application answers on the Profile tab in Tailor."),
    ...boxes.map((b) => b.row),
    save,
  );
  box.hidden = false;
}
