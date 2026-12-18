/** The popup: send the posting to Tailor, or fill the form on this page. */
import { draftOffer, restoreDrafts } from "./draftsView";
import type { Application, DraftJob, FillOptions, PageContext, StagedAttempt, TabReport } from "./messages";
import { ELSEWHERE } from "./page/answers";
import { REASON } from "./page/reasons";
import { $, ask, busy, showError } from "./popupKit";

function describe(app: Application): string {
  return `${app.company} · ${app.role} (${app.date})`;
}

let page: PageContext = {
  title: "",
  company: "",
  matches: [],
  recent: [],
  place: "",
  countries: [],
  jobCountry: "",
  attempts: [],
  attemptMatch: null,
  attached: null,
  canConfirm: false,
};

// "Files from" values: a saved application's id, or a staged one as "staged:<id>:<generation>".
const STAGED = "staged:";
const stagedValue = (a: StagedAttempt) => `${STAGED}${a.id}:${a.generation}`;

/** What "Files from" picked: a saved application, a staged one, or neither. */
function picked(): Pick<FillOptions, "applicationId" | "attempt"> {
  const value = $<HTMLSelectElement>("application").value;
  if (!value.startsWith(STAGED)) return { applicationId: value || null, attempt: null };
  const [id = "", generation = ""] = value.slice(STAGED.length).split(":");
  return { applicationId: null, attempt: { id, generation: Number(generation) } };
}

/** The job the form is for: the picked application, else the title and company read off the page. */
function currentJob(): DraftJob {
  return { applicationId: picked().applicationId, company: page.company, role: page.title };
}

function describeStaged(attempt: StagedAttempt): string {
  return `${attempt.manifest?.company ?? "?"} · ${attempt.manifest?.role ?? "?"} (staged ${attempt.manifest?.date ?? ""})`;
}

function fillApplications(context: PageContext): void {
  page = context;
  const select = $<HTMLSelectElement>("application");
  select.replaceChildren();
  const add = (parent: HTMLElement, value: string, text: string) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = text;
    parent.append(option);
  };
  add(select, "", "No files, answers only");
  // Staged first: they are the jobs about to be sent. Picking one is always the user's choice.
  if (context.attempts.length) {
    const group = document.createElement("optgroup");
    group.label = "Staged, not sent yet";
    context.attempts.forEach((a) => add(group, stagedValue(a), describeStaged(a)));
    select.append(group);
  }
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
  // Preselected only when its job key is exactly this page's job.
  const exact = context.attempts.find((a) => a.id === context.attemptMatch);
  select.value = exact ? stagedValue(exact) : (context.matches[0]?.id ?? "");
  const job = [context.title, context.company].filter(Boolean).join(" at ");
  $("page-job").textContent = exact
    ? `Staged for this job: ${describeStaged(exact)}.`
    : context.matches.length
    ? `This page looks like ${describe(context.matches[0]!)}.`
    : job
      ? `No saved application matches ${job}. Save one in Tailor first to attach its files.`
      : "Pick which application's files to attach.";
}

/** "I submitted this", when Tailor attached a staged application's files in this tab. */
function offerConfirm(tabId: number, context: PageContext): void {
  const attached = context.attached;
  $("confirm").hidden = !attached;
  if (!attached) return;
  $("confirm-job").textContent = context.canConfirm
    ? `Tailor found a receipt for the reviewed application to ${attached.company}. Confirm only if the ATS received it.`
    : `Check the final form and staged attachments for ${attached.role} at ${attached.company} before submitting.`;
  const button = $<HTMLButtonElement>("confirm-submitted");
  button.textContent = context.canConfirm ? "I submitted this" : "Review complete";
  const documentId = attached.documentId;
  button.onclick = (event) => {
    if (!event.isTrusted) return;
    if (!context.canConfirm) {
      void busy(button, "Checking attachments…", async () => {
        await ask({ type: "review", tabId, documentId });
        $("status").textContent = "Reviewed. Submit the form yourself. If the page changes, confirm from To apply.";
      });
      return;
    }
    void busy(button, "Recording…", async () => {
      const what = await ask<string>({ type: "confirm", tabId, documentId });
      $("status").textContent = `Recorded ${what} as applied.`;
      $("confirm").hidden = true;
    });
  };
}

/** Where the job is decides the work authorization answers; shown only when the user keeps them per country. */
function fillJobCountry(context: PageContext): void {
  $("job-country-row").hidden = !context.countries.length;
  if (!context.countries.length) return;
  const select = $<HTMLSelectElement>("job-country");
  const choices: [string, string][] = [
    ["", "Not sure, leave work questions for me"],
    ...context.countries.map((c): [string, string] => [c, c]),
    [ELSEWHERE, "Somewhere else"],
  ];
  select.replaceChildren(
    ...choices.map(([value, text]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = text;
      return option;
    }),
  );
  select.value = context.jobCountry;
  $("job-place").textContent = context.place
    ? `The posting says ${context.place}. This picks your work authorization answers.`
    : "Couldn't tell where the job is from this page. This picks your work authorization answers.";
}

/** The picked job country; with no per-country answers, the plain ones always apply. */
function jobCountry(): string {
  return page.countries.length ? $<HTMLSelectElement>("job-country").value : ELSEWHERE;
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
  box.replaceChildren(
    summary,
    ...list("Added to the experience step:", report.added ?? []),
    ...list("Left for you:", [...(report.problems ?? []), ...items], new Set([...required].map((i) => i + (report.problems?.length ?? 0)))),
  );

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
        const more = await ask<TabReport>({ type: "match", tabId, fields: unknown, jobCountry: jobCountry() });
        const filledIds = new Set(unknown.map((f) => f.id));
        const stillLeft = [...left.filter((f) => !filledIds.has(f.id)), ...more.left];
        showReport(tabId, { ...report, filled: [...report.filled, ...more.filled], left: stillLeft }, true);
      }),
    );
    box.append(button, note);
  }
  box.append(...draftOffer(tabId, left, currentJob));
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

  ask<PageContext>({ type: "context", tabId })
    .then((reply) => {
      // An older background worker (still running until the extension reloads) leaves newer fields out.
      const context = {
        ...page,
        ...reply,
        countries: reply.countries ?? [],
        jobCountry: reply.jobCountry ?? "",
        attempts: reply.attempts ?? [],
        attemptMatch: reply.attemptMatch ?? null,
        attached: reply.attached ?? null,
      };
      fillApplications(context);
      fillJobCountry(context);
      offerConfirm(tabId, context);
    })
    .catch(showError);
  restoreDrafts(tabId).catch(showError);

  const capture = $<HTMLButtonElement>("capture");
  capture.addEventListener("click", () =>
    busy(capture, "Sending…", async () => {
      const title = await ask<string>({ type: "capture", tabId });
      $("status").textContent = `Sent ${title} to Tailor.`;
    }),
  );

  const queue = $<HTMLButtonElement>("queue");
  queue.addEventListener("click", () =>
    busy(queue, "Adding…", async () => {
      const what = await ask<string>({ type: "queue", tabId });
      $("status").textContent = `Added ${what} to your To apply list.`;
    }),
  );

  const fill = $<HTMLButtonElement>("fill");
  fill.addEventListener("click", () =>
    busy(fill, "Filling…", async () => {
      const options: FillOptions = {
        ...picked(),
        jobCountry: jobCountry(),
        attachResume: $<HTMLInputElement>("attach-resume").checked,
        attachLetter: $<HTMLInputElement>("attach-letter").checked,
        follow: $<HTMLInputElement>("follow").checked,
        autosave: $<HTMLInputElement>("autosave").checked,
      };
      showReport(tabId, await ask<TabReport>({ type: "fill", tabId, options }));
    }),
  );
}

void main();
