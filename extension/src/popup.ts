/** The popup: send the posting to Tailor, or fill the form on this page. */
import type { Application, FillOptions, PageContext, Reply, Request, TabReport } from "./messages";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function ask<T>(request: Request): Promise<T> {
  const reply = (await chrome.runtime.sendMessage(request)) as Reply<T> | undefined;
  if (!reply) throw new Error("The extension's background worker didn't answer; try again.");
  if (!reply.ok) throw new Error(reply.error);
  return reply.value;
}

function showError(error: unknown): void {
  const box = $("error");
  box.textContent = error instanceof Error ? error.message : String(error);
  box.hidden = false;
}

function clearError(): void {
  $("error").hidden = true;
}

/** Run ``work`` with ``button`` showing ``busy`` and every button disabled. */
async function busy(button: HTMLButtonElement, label: string, work: () => Promise<void>): Promise<void> {
  const idle = button.textContent;
  const buttons = Array.from(document.querySelectorAll("button"));
  buttons.forEach((b) => (b.disabled = true));
  button.textContent = label;
  clearError();
  try {
    await work();
  } catch (error) {
    showError(error);
  } finally {
    button.textContent = idle;
    buttons.forEach((b) => (b.disabled = false));
  }
}

function describe(app: Application): string {
  return `${app.company} · ${app.role} (${app.date})`;
}

function fillApplications(context: PageContext): void {
  const select = $<HTMLSelectElement>("application");
  select.replaceChildren();
  const add = (parent: HTMLElement, value: string, text: string) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = text;
    parent.append(option);
  };
  add(select, "", "No files, answers only");
  const groups: [string, Application[]][] = [
    ["Matches this page", context.matches],
    ["Recent", context.recent.filter((r) => !context.matches.some((m) => m.id === r.id))],
  ];
  for (const [label, apps] of groups) {
    if (!apps.length) continue;
    const group = document.createElement("optgroup");
    group.label = label;
    apps.forEach((app) => add(group, app.id, describe(app)));
    select.append(group);
  }
  select.value = context.matches[0]?.id ?? "";
  const job = [context.title, context.company].filter(Boolean).join(" at ");
  $("page-job").textContent = context.matches.length
    ? `This page looks like ${describe(context.matches[0]!)}.`
    : job
      ? `No saved application matches ${job}. Save one in Tailor first to attach its files.`
      : "Pick which application's files to attach.";
}

function list(title: string, items: string[], requiredAt: Set<number> = new Set()): HTMLElement[] {
  if (!items.length) return [];
  const heading = document.createElement("p");
  heading.textContent = title;
  const ul = document.createElement("ul");
  items.forEach((text, index) => {
    const li = document.createElement("li");
    li.textContent = text;
    if (requiredAt.has(index)) li.className = "required";
    ul.append(li);
  });
  return [heading, ul];
}

const REASON: Record<string, string> = { no_answer: "no saved answer", no_option: "no option matches your answer" };

function showReport(tabId: number, report: TabReport, aiTried = false): void {
  const box = $("result");
  const summary = document.createElement("p");
  summary.className = report.filled.length || report.attached.length ? "ok" : "";
  summary.textContent =
    `Filled ${report.filled.length} field${report.filled.length === 1 ? "" : "s"}` +
    (report.attached.length ? `, attached ${report.attached.join(" and ")}` : "") +
    (report.kept ? `; left ${report.kept} already answered` : "") +
    ".";
  const left = report.left;
  const required = new Set(left.flatMap((f, i) => (f.required ? [i] : [])));
  const items = left.map((f) => (f.reason === "unknown" ? f.label || "(unlabelled field)" : `${f.label}: ${REASON[f.reason]}`));
  box.replaceChildren(summary, ...list("Left for you:", items, required));

  const unknown = left.filter((f) => f.reason === "unknown" && f.kind !== "file" && f.label);
  if (unknown.length && !aiTried) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "primary";
    button.textContent = `Ask AI about ${unknown.length} field${unknown.length === 1 ? "" : "s"}`;
    const note = document.createElement("p");
    note.className = "hint";
    note.textContent = "The AI sees these questions and the names of your saved answers, never the answers themselves.";
    button.addEventListener("click", () =>
      busy(button, "Asking…", async () => {
        const more = await ask<TabReport>({ type: "match", tabId, fields: unknown });
        const filledIds = new Set(unknown.map((f) => f.id));
        const stillLeft = [...left.filter((f) => !filledIds.has(f.id)), ...more.left];
        showReport(tabId, { ...report, filled: [...report.filled, ...more.filled], left: stillLeft }, true);
      }),
    );
    box.append(button, note);
  }
  box.hidden = false;
}

async function main(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabId = tab?.id;
  if (tabId === undefined) return;
  try {
    await ask({ type: "hello" });
  } catch (error) {
    $("status").textContent = "";
    showError(error);
    return;
  }
  $("status").textContent = "Connected to Tailor.";
  $("tools").hidden = false;

  ask<PageContext>({ type: "context", tabId }).then(fillApplications, showError);

  const capture = $<HTMLButtonElement>("capture");
  capture.addEventListener("click", () =>
    busy(capture, "Sending…", async () => {
      const title = await ask<string>({ type: "capture", tabId });
      $("status").textContent = `Sent ${title} to Tailor.`;
    }),
  );

  const fill = $<HTMLButtonElement>("fill");
  fill.addEventListener("click", () =>
    busy(fill, "Filling…", async () => {
      const options: FillOptions = {
        applicationId: $<HTMLSelectElement>("application").value || null,
        attachResume: $<HTMLInputElement>("attach-resume").checked,
        attachLetter: $<HTMLInputElement>("attach-letter").checked,
      };
      showReport(tabId, await ask<TabReport>({ type: "fill", tabId, options }));
    }),
  );
}

void main();
