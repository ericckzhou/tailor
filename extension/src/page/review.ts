/** A connected review exists only in the browser document that holds the staged files. */
import { adapterKeys } from "./adapters";
import { classify } from "./classify";
import { isConfirmationPage } from "./confirmation";
import { collectFields } from "./fields";
import type { ExpectedAttachments } from "../messages";

function selectedFiles(doc: Document, host: string, expected: ExpectedAttachments) {
  const keys = adapterKeys(doc, host);
  const fields = collectFields(doc).filter((field) => field.kind === "file");
  return Object.entries(expected).map(([kind, info]) => {
    const inputs = fields.map((field) => ({
      input: field.elements[0] as HTMLInputElement, key: keys.get(field.elements[0]!) ?? classify(field, []),
    })).filter((field) => field.key === kind);
    const input = inputs.length === 1 ? inputs[0]?.input : undefined;
    const file = input?.files?.length === 1 ? input.files[0] : undefined;
    if (!input || !file || !info || file.name !== info.filename || file.size !== info.bytes) {
      throw new Error(`Verify the staged ${kind === "resume" ? "resume" : "cover letter"} in the form before reviewing.`);
    }
    return { input, file, digest: info.sha256 };
  });
}

function snapshot(form: HTMLFormElement): string {
  return JSON.stringify([form.action, form.method, form.enctype, Array.from(form.elements).map((el) => {
    if (el instanceof HTMLInputElement) return [el.name, el.type, el.value, el.checked, el.disabled];
    if (el instanceof HTMLSelectElement) return [el.name, el.disabled, Array.from(el.selectedOptions).map((o) => o.value)];
    if (el instanceof HTMLTextAreaElement) return [el.name, el.disabled, el.value];
    return [el.tagName, el.getAttribute("formaction"), el.getAttribute("formmethod")];
  })]);
}

/** Verify each file independently and watch the exact form for a trusted, unchanged submit event. */
export async function prepareReview(
  doc: Document,
  url: string,
  expected: ExpectedAttachments,
  trusted = (event: Event) => event.isTrusted,
) {
  const files = selectedFiles(doc, new URL(url).hostname, expected);
  const form = files[0]?.input.form;
  if (!expected.resume || !form || files.some(({ input }) => input.form !== form) ||
      new URL(form.action, url).origin !== new URL(url).origin) {
    throw new Error("Tailor could not verify one application form. Review and confirm it manually in Tailor.");
  }
  const original = snapshot(form);
  const unchanged = () => doc.location?.href === url && form.isConnected && original === snapshot(form) &&
    files.every(({ input, file }) => input.isConnected && input.form === form && input.files?.length === 1 && input.files[0] === file);
  for (const { file, digest } of files) {
    const bytes = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    const actual = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (actual !== digest) throw new Error("An attachment differs from the staged PDF.");
  }
  let armed = false;
  let valid = true;
  let submitted = false;
  let intent: HTMLButtonElement | HTMLInputElement | null = null;
  const invalidate = () => { valid = false; submitted = false; intent = null; };
  // Chromium may dispatch change on blur after a value was already included in review.
  const onEdit = () => { if (!unchanged()) invalidate(); };
  const onClick = (event: Event) => {
    if (!(event.target instanceof Element) || !trusted(event)) return;
    const button = event.target.closest<HTMLButtonElement | HTMLInputElement>("button, input");
    if (button?.form !== form || !["submit", "image"].includes(button.type)) return;
    intent = button;
    // The native submit event follows the user's activation of this control.
    setTimeout(() => { if (intent === button) intent = null; }, 0);
  };
  const onSubmit = (event: Event) => {
    if (event.target !== form) return;
    const submitter = (event as SubmitEvent).submitter;
    const override = submitter?.hasAttribute("formaction") || submitter?.hasAttribute("formmethod");
    submitted = armed && valid && intent !== null && intent === submitter &&
      !override && trusted(event) && unchanged() && !isConfirmationPage(url, doc);
    intent = null;
  };
  doc.addEventListener("input", onEdit, true);
  doc.addEventListener("change", onEdit, true);
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("submit", onSubmit, true);
  return {
    arm(): boolean {
      armed = valid && unchanged();
      return armed;
    },
    receipt(): boolean {
      const href = doc.location?.href;
      if (!href || !submitted) return false;
      const source = new URL(url);
      const current = new URL(href);
      const jobPath = source.pathname.replace(/\/$/, "").replace(/\/apply$/, "");
      const path = current.pathname.replace(/\/$/, "");
      return source.origin === current.origin &&
        (href === url || path === `${jobPath}/confirmation` || path === `${jobPath}/thanks`) &&
        isConfirmationPage(href, doc);
    },
    stop(): void {
      invalidate();
      doc.removeEventListener("input", onEdit, true);
      doc.removeEventListener("change", onEdit, true);
      doc.removeEventListener("click", onClick, true);
      doc.removeEventListener("submit", onSubmit, true);
    },
  };
}
