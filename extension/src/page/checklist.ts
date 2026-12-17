/**
 * A small panel on the form's page: what Tailor filled on this step, and a checklist of what is left
 * for the user, each item a jump to its field that ticks itself off once answered. It lives in a
 * shadow root so the page's styles don't reach it and the form readers never see it.
 */
import { collectFields, FIELD_ATTR, hasAnswer } from "./fields";
import type { FillReport, LeftField } from "./fill";
import { findSections } from "./history";
import { REASON } from "./reasons";

export const CHECKLIST_ID = "tailor-checklist";

/**
 * Whether a click on "I submitted this" came from the user rather than a page script (``isTrusted``).
 * Tests swap the check, since jsdom can't make a trusted event; pages can't reach it (isolated world).
 */
export const TRUST = { check: (event: Event) => event.isTrusted };

export interface Checklist {
  /** Add one fill's results. */
  add: (report: FillReport) => void;
  /** Say whether a fill is running. */
  busy: (busy: boolean) => void;
  /** Read the page again: tick answered fields, drop those of steps the user has left. */
  refresh: () => void;
  remove: () => void;
  /** The panel's host element, so a watch can ignore the panel's own changes. */
  host: HTMLElement;
}

export interface ChecklistOptions {
  prefix: string;
  /** Whether Tailor keeps filling new steps; the panel then offers Stop rather than Close. */
  following: boolean;
  /** The user pressed Stop or Close. */
  onClose: () => void;
  /** Offer "I submitted this" for the staged documents Tailor attached in this tab. */
  confirm?: ConfirmOffer;
}

export interface ConfirmOffer {
  /** Whether to show the button now: the page says the application went in. */
  shown: () => boolean;
  /** Tell Tailor the user submitted; resolves to an error to show, or null once recorded (the tab then closes). */
  send: () => Promise<string | null>;
}

// The extension's palette (static/ui.css), so the panel looks like the popup.
const STYLE = `
:host { all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; }
.panel {
  --bg: #f6f4ef; --fg: #17202e; --muted: #545c6b; --faint: #646b78; --line: #e3dfd5;
  --accent: #1f3a5f; --accent-hover: #172d4a; --on-accent: #ffffff; --neg: #9e3b30; --pos: #2d6a49;
  width: 300px; max-height: min(460px, calc(100vh - 32px)); display: flex; flex-direction: column;
  background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 10px;
  box-shadow: 0 6px 24px rgb(0 0 0 / 0.18); font: 13px/1.45 "Inter Variable", "Segoe UI", system-ui, sans-serif;
  box-sizing: border-box;
}
@media (prefers-color-scheme: dark) {
  .panel {
    --bg: #0e131b; --fg: #ebe7df; --muted: #a7aebb; --faint: #8a92a1; --line: #243042;
    --accent: #9db8de; --accent-hover: #b6cbe8; --on-accent: #0e131b; --neg: #eb9a8c; --pos: #7cc39c;
  }
}
* { box-sizing: border-box; }
header { display: flex; align-items: center; gap: 8px; padding: 8px 10px 8px 12px; }
header strong { font-size: 13.5px; }
.state { flex: 1; color: var(--faint); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.body { overflow: auto; padding: 0 12px 12px; border-top: 1px solid var(--line); }
.panel.small .body { display: none; }
p { margin: 8px 0 4px; }
.head { font-weight: 550; }
.ok { color: var(--pos); }
.hint { color: var(--faint); font-size: 12px; }
ul { list-style: none; margin: 2px 0 6px; padding: 0; }
li { margin: 3px 0; }
li.line { padding-left: 14px; text-indent: -14px; }
li.line::before { content: "• "; color: var(--faint); }
button {
  height: 28px; padding: 0 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg);
  color: var(--fg); font: inherit; font-weight: 550; cursor: pointer;
}
button:hover { border-color: var(--muted); }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
button.icon { width: 28px; padding: 0; font-weight: 400; }
button.item {
  display: flex; gap: 6px; width: 100%; height: auto; padding: 3px 4px; border: 0; background: none;
  text-align: left; font-weight: 400; border-radius: 6px;
}
button.item:hover { background: color-mix(in srgb, var(--accent) 10%, transparent); }
.box {
  flex: none; width: 14px; height: 14px; margin-top: 2px; border: 1.5px solid var(--muted); border-radius: 4px;
  display: grid; place-items: center; font-size: 10px; line-height: 1;
}
.done .box { border-color: var(--pos); background: var(--pos); color: var(--bg); }
.done .text { color: var(--faint); text-decoration: line-through; }
.why { display: block; color: var(--faint); font-size: 12px; }
.req { color: var(--neg); font-size: 12px; }
.actions { display: flex; justify-content: flex-end; margin-top: 8px; }
.confirm { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--line); }
button.primary { width: 100%; background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
button.primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
button.primary:disabled { opacity: 0.6; cursor: default; }
.error { color: var(--neg); }
`;

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className = "", text = "") {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** Bring a field into view and put the cursor in it, as a person would after reading the checklist. */
function jump(target: HTMLElement): void {
  target.scrollIntoView?.({ block: "center", behavior: "smooth" });
  target.focus?.({ preventScroll: true });
  const before = target.style.outline;
  target.style.outline = "3px solid #d08a1e";
  setTimeout(() => (target.style.outline = before), 1600);
}

export function createChecklist(doc: Document, options: ChecklistOptions): Checklist {
  doc.getElementById(CHECKLIST_ID)?.remove();
  const host = el(doc, "div");
  host.id = CHECKLIST_ID;
  const shadow = host.attachShadow({ mode: "open" });
  const style = el(doc, "style");
  style.textContent = STYLE;
  const panel = el(doc, "section", "panel");
  panel.setAttribute("aria-label", "Tailor checklist");
  shadow.append(style, panel);

  const header = el(doc, "header");
  const state = el(doc, "span", "state");
  const small = el(doc, "button", "icon", "–");
  small.type = "button";
  small.title = "Minimize";
  small.setAttribute("aria-label", "Minimize");
  header.append(el(doc, "strong", "", "Tailor"), state, small);
  const body = el(doc, "div", "body");
  panel.append(header, body);

  // Everything left for the user so far, by field id; only fields still on the page are shown.
  const left = new Map<string, LeftField>();
  let experience: { added: string[]; problems: string[] } = { added: [], problems: [] };
  let running = false;
  let closed = false;
  // What the panel last showed; the page changes often, and redrawing the same list would steal focus.
  let shown = "";
  // "I submitted this": sending, and what came back (an error, or that it was recorded).
  let sending = false;
  let confirmed: { error: string | null } | null = null;

  small.addEventListener("click", () => {
    const now = panel.classList.toggle("small");
    small.textContent = now ? "+" : "–";
    small.title = now ? "Show" : "Minimize";
    small.setAttribute("aria-label", small.title);
  });

  const close = () => {
    if (closed) return;
    closed = true;
    host.remove();
    options.onClose();
  };

  const render = () => {
    const fields = new Map(collectFields(doc, options.prefix).map((f) => [f.id, f]));
    const items = [...left.values()]
      .filter((f) => doc.querySelector(`[${FIELD_ATTR}="${f.id}"]`)?.isConnected)
      .map((f) => ({ field: f, done: !!fields.get(f.id) && hasAnswer(fields.get(f.id)!) }))
      // Open items first, required ones at the top.
      .sort((a, b) => Number(a.done) - Number(b.done) || Number(b.field.required) - Number(a.field.required));
    const open = items.filter((i) => !i.done).length;
    const filled = doc.querySelectorAll("[data-tailor-filled]").length;
    const onStep = Object.keys(findSections(doc)).length > 0;
    const offering = !!options.confirm?.shown() || sending || confirmed !== null;
    const key = JSON.stringify([
      running, filled, onStep, experience, items.map((i) => [i.field.id, i.done]), offering, sending, confirmed,
    ]);
    if (key === shown) return;
    shown = key;

    state.textContent = offering
      ? "Application sent?"
      : running
      ? "Filling…"
      : open
        ? `${plural(open, "field")} left for you`
        : options.following
          ? "Watching for the next step"
          : "Nothing left on this step";

    const parts: HTMLElement[] = [];
    if (filled) parts.push(el(doc, "p", "ok", `Filled ${plural(filled, "field")} on this page, outlined in blue.`));
    if (items.length) {
      parts.push(el(doc, "p", "head", open ? `Left for you: ${open} of ${items.length}` : "All answered"));
      const ul = el(doc, "ul");
      for (const { field, done } of items) {
        const li = el(doc, "li", done ? "done" : "");
        const item = el(doc, "button", "item");
        item.type = "button";
        const text = el(doc, "span", "text", field.label || "(unlabelled field)");
        if (field.required && !done) text.append(" ", el(doc, "span", "req", "required"));
        const why = REASON[field.reason];
        if (why && !done) text.append(el(doc, "span", "why", why));
        item.append(el(doc, "span", "box", done ? "✓" : ""), text);
        item.addEventListener("click", () => {
          const target = doc.querySelector<HTMLElement>(`[${FIELD_ATTR}="${field.id}"]`);
          if (target) jump(target);
        });
        li.append(item);
        ul.append(li);
      }
      parts.push(ul);
    }
    if (onStep) {
      for (const [title, lines] of [
        ["Added to the experience step:", experience.added],
        ["Finish these yourself:", experience.problems],
      ] as const) {
        if (!lines.length) continue;
        const ul = el(doc, "ul");
        lines.forEach((line) => ul.append(el(doc, "li", "line", line)));
        parts.push(el(doc, "p", "head", title), ul);
      }
    }
    if (offering) parts.push(confirmSection());
    else if (!parts.length) parts.push(el(doc, "p", "hint", running ? "Filling this step…" : "Nothing to fill on this step."));
    if (!offering) parts.push(
      el(
        doc,
        "p",
        "hint",
        options.following
          ? "Fills each step once as it appears. Never submits: check every answer, then press Next yourself."
          : "Never submits: check every answer before you send it.",
      ),
    );
    const actions = el(doc, "div", "actions");
    const stop = el(doc, "button", "", options.following ? "Stop filling" : "Close");
    stop.type = "button";
    stop.addEventListener("click", close);
    actions.append(stop);
    parts.push(actions);
    body.replaceChildren(...parts);
  };

  /** The button that records the staged documents as sent. Only a real click counts: a page script's doesn't. */
  function confirmSection(): HTMLElement {
    const box = el(doc, "div", "confirm");
    const done = confirmed !== null && confirmed.error === null;
    box.append(
      el(
        doc,
        "p",
        "hint",
        done
          ? "Recorded as applied. Closing this tab…"
          : "Submitted the form yourself? Tailor then records the documents it attached here as sent, and closes this tab.",
      ),
    );
    if (!done) {
      const button = el(doc, "button", "primary", sending ? "Recording…" : "I submitted this");
      button.type = "button";
      button.disabled = sending;
      button.addEventListener("click", (event) => {
        if (!TRUST.check(event) || sending || !options.confirm) return;
        sending = true;
        render();
        void options.confirm.send().then(
          (error) => {
            sending = false;
            confirmed = { error };
            render();
          },
          (error: unknown) => {
            sending = false;
            confirmed = { error: error instanceof Error ? error.message : String(error) };
            render();
          },
        );
      });
      box.append(button);
    }
    if (confirmed?.error) {
      const error = el(doc, "p", "error", confirmed.error);
      error.setAttribute("role", "alert");
      box.append(error);
    }
    return box;
  }

  (doc.body ?? doc.documentElement).append(host);
  render();

  return {
    host,
    add: (report) => {
      report.left.forEach((f) => left.set(f.id, f));
      if (report.added?.length || report.problems?.length) {
        experience = { added: report.added ?? [], problems: report.problems ?? [] };
      }
      render();
    },
    busy: (now) => {
      running = now;
      render();
    },
    refresh: () => {
      if (!closed) render();
    },
    remove: () => {
      closed = true;
      host.remove();
    },
  };
}
