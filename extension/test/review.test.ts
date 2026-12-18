// @vitest-environment-options { "url": "https://jobs.lever.co/acme/q123/apply" }
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { prepareReview } from "../src/page/review";

const URL = "https://jobs.lever.co/acme/q123/apply";
const expected = (filename: string, text: string) => ({
  filename, sha256: text.charCodeAt(0).toString(16).repeat(32), bytes: text.length,
});

function attach(label: string, filename: string, text: string) {
  const field = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const file = new File([text], filename);
  const data = Uint8Array.from(text, (char) => char.charCodeAt(0));
  Object.defineProperty(file, "arrayBuffer", { value: async () => data.buffer });
  Object.defineProperty(field, "files", { configurable: true, value: [file] });
}

beforeEach(() => {
  history.replaceState(null, "", URL);
  vi.stubGlobal("crypto", { subtle: { digest: async (_: string, input: ArrayBuffer) =>
    new Uint8Array(32).fill(new Uint8Array(input)[0]!).buffer } });
  document.body.innerHTML = `<form method="post">
    <input aria-label="Email" value="test@example.invalid">
    <input aria-label="Resume" type="file">
    <input aria-label="Cover letter" type="file">
    <button type="submit">Submit</button>
  </form>`;
  attach("Resume", "Resume.pdf", "resume");
});
afterEach(() => vi.unstubAllGlobals());

const reviewed = { resume: expected("Resume.pdf", "resume"), cover_letter: expected("Cover.pdf", "letter") };
function submit() {
  const button = document.querySelector("button")!;
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });
  click.preventDefault(); // issue the matching submit event explicitly in the fixture
  button.dispatchEvent(click);
  document.querySelector("form")!.dispatchEvent(new SubmitEvent("submit", {
    bubbles: true, cancelable: true, submitter: button,
  }));
}

it("checks the cover letter independently and rejects replacement bytes with the same name", async () => {
  await expect(prepareReview(document, URL, reviewed)).rejects.toThrow(/cover letter/);
  attach("Cover letter", "Cover.pdf", "forged");
  await expect(prepareReview(document, URL, reviewed)).rejects.toThrow(/differs/);
});

it("requires review, an unchanged trusted submit, and a receipt for this requisition", async () => {
  attach("Cover letter", "Cover.pdf", "letter");
  const review = await prepareReview(document, URL, reviewed, () => true);
  try {
    expect(review.arm()).toBe(true);
    // Chromium commits a previously edited field on blur, even if review already saw that value.
    document.querySelector('[aria-label="Email"]')!.dispatchEvent(new Event("change", { bubbles: true }));
    submit();
    history.replaceState(null, "", "/acme/other/thanks");
    expect(review.receipt()).toBe(false);
    history.replaceState(null, "", "/acme/q123/thanks");
    expect(review.receipt()).toBe(true);
  } finally { review.stop(); }
});

it.each(["changed field", "replaced file", "synthetic submit"])("refuses a receipt after %s", async (change) => {
  attach("Cover letter", "Cover.pdf", "letter");
  const review = await prepareReview(document, URL, reviewed, () => change !== "synthetic submit");
  try {
    expect(review.arm()).toBe(true);
    if (change === "changed field") document.querySelector<HTMLInputElement>('input[aria-label="Email"]')!.value = "new@example.invalid";
    if (change === "replaced file") attach("Cover letter", "Cover.pdf", "letter");
    submit();
    history.replaceState(null, "", "/acme/q123/thanks");
    expect(review.receipt()).toBe(false);
  } finally { review.stop(); }
});
