import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkBase } from "../src/api";
import { collectFields, FIELD_ATTR } from "../src/page/fields";
import { fileFrom, fillForm, fillMatched, fillText, type FillData } from "../src/page/fill";

const DATA: FillData = {
  answers: {
    first_name: "Alex",
    last_name: "Example",
    email: "alex@example.com",
    phone: "555-0100",
    linkedin: "https://linkedin.com/in/alex",
    needs_sponsorship: "No",
    work_authorization: "Yes",
    gender: "Decline to self-identify",
    years_experience: "5+",
  },
  custom: [{ question: "Why do you want to work here?", answer: "The mission." }],
  files: { resume: { name: "Alex-Example-Resume.pdf", base64: btoa("%PDF-1.5") } },
};

// Roughly the classic Greenhouse form: ids for the basics, labelled questions, file inputs behind buttons.
const GREENHOUSE = `
  <form id="application_form">
    <label for="first_name">First Name *</label><input id="first_name" required>
    <label for="last_name">Last Name *</label><input id="last_name" required>
    <label for="email">Email *</label><input id="email" type="email" required>
    <label for="phone">Phone</label><input id="phone" type="tel" value="already typed">
    <div><label>Resume/CV *</label><input type="file" id="resume" style="display:none"></div>
    <div><label>Cover Letter</label><input type="file" id="cover_letter" style="display:none"></div>
    <label for="q1">LinkedIn Profile</label><input id="q1" name="job_application[answers_attributes][0][text_value]">
    <label for="q2">Will you now or in the future require sponsorship?</label>
    <select id="q2"><option value="">Please select</option><option value="1">Yes</option><option value="0">No</option></select>
    <label for="q3">Why do you want to work here?</label><textarea id="q3"></textarea>
    <label for="q4">What's your favourite data structure?</label><input id="q4">
    <label for="q5">Years of experience</label><input id="q5" type="number">
    <fieldset><legend>Gender</legend>
      <label><input type="radio" name="gender" value="m"> Male</label>
      <label><input type="radio" name="gender" value="f"> Female</label>
      <label><input type="radio" name="gender" value="d"> I don't wish to answer</label>
    </fieldset>
    <input type="hidden" name="token" value="x">
    <input type="submit" value="Submit">
  </form>`;

function form(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("collectFields", () => {
  it("reads labels, required marks and radio groups, and skips hidden and button inputs", async () => {
    const fields = collectFields(form(GREENHOUSE));
    const byLabel = Object.fromEntries(fields.map((f) => [f.label, f]));
    expect(byLabel["First Name"]).toMatchObject({ kind: "text", required: true });
    expect(byLabel["Resume/CV"]).toMatchObject({ kind: "file" });
    expect(byLabel["Gender"]).toMatchObject({ kind: "radio", options: ["Male", "Female", "I don't wish to answer"] });
    expect(byLabel["Gender"]!.elements).toHaveLength(3);
    expect(fields.some((f) => f.label.includes("token") || f.label === "Submit")).toBe(false);
    expect(document.querySelector("#q1")!.getAttribute(FIELD_ATTR)).toMatch(/^f\d+$/);
  });

  it("finds a radio group's question in the text before it, not in an option's label", async () => {
    const fields = collectFields(
      form(`<div><div class="q">Are you open to relocation?</div><div>
        <input type="radio" id="r1" name="reloc" value="y"><label for="r1">Yes</label>
        <input type="radio" id="r2" name="reloc" value="n"><label for="r2">No</label></div></div>`),
    );
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ label: "Are you open to relocation?", options: ["Yes", "No"] });
  });
});

describe("fillForm", () => {
  it("fills what it knows, attaches the resume, keeps typed answers and reports the rest", async () => {
    const setFiles = vi.fn();
    const report = await fillForm(form(GREENHOUSE), "boards.greenhouse.io", DATA, { setFiles });

    const value = (sel: string) => (document.querySelector(sel) as HTMLInputElement).value;
    expect(value("#first_name")).toBe("Alex");
    expect(value("#email")).toBe("alex@example.com");
    expect(value("#phone")).toBe("already typed");
    expect(value("#q1")).toBe("https://linkedin.com/in/alex");
    expect(value("#q2")).toBe("0");
    expect(value("#q3")).toBe("The mission.");
    expect(value("#q5")).toBe("5");
    expect((document.querySelector("input[value=d]") as HTMLInputElement).checked).toBe(true);

    expect(setFiles).toHaveBeenCalledTimes(1);
    expect(setFiles.mock.calls[0]![0]).toBe(document.querySelector("#resume"));
    expect(report.attached).toEqual(["Alex-Example-Resume.pdf"]);
    expect(report.kept).toBe(1);
    expect(report.left.map((f) => [f.label, f.reason])).toEqual([["What's your favourite data structure?", "unknown"]]);
    expect(report.filled.map((f) => f.key)).toContain("needs_sponsorship");
  });

  it("doesn't upload again when the page already shows an uploaded file", async () => {
    const setFiles = vi.fn();
    form(`<div class="field"><label>Resume/CV *</label>
      <div class="chosen"><span>Eric-Resume-Magna.pdf</span><button type="button">Remove</button></div>
      <input type="file" id="resume" style="display:none"></div>`);
    const report = await fillForm(document.body, "example.com", DATA, { setFiles });
    expect(setFiles).not.toHaveBeenCalled();
    expect(report.kept).toBe(1);
  });

  it("doesn't upload again over a Workday file list", async () => {
    const setFiles = vi.fn();
    form(`<div data-automation-id="resumeSection"><h3>Resume/CV</h3>
      <div data-automation-id="file-upload-item"><span data-automation-id="file-upload-item-name">resume.docx</span></div>
      <div><input type="file" data-automation-id="file-upload-input-ref"></div></div>`);
    await fillForm(document.body, "acme.wd3.myworkdayjobs.com", DATA, { setFiles });
    expect(setFiles).not.toHaveBeenCalled();
  });

  it.each([
    "Upload your resume (e.g. MyResume.pdf)",
    "e.g. Jane-Doe-Resume.pdf",
    "Example: resume.docx",
  ])("still uploads when the hint shows an example file name: %s", async (hint) => {
    const setFiles = vi.fn();
    form(`<div class="field"><label>Resume/CV *</label><p>${hint}</p>
      <input type="file" id="resume" style="display:none"></div>`);
    await fillForm(document.body, "example.com", DATA, { setFiles });
    expect(setFiles).toHaveBeenCalledTimes(1);
  });

  it("doesn't upload again when the file name sits right beside the Remove button", async () => {
    const setFiles = vi.fn();
    form(`<div class="field"><label>Resume/CV *</label>
      <div>Eric Resume (1).pdf<button type="button">Remove</button></div>
      <input type="file" id="resume" style="display:none"></div>`);
    await fillForm(document.body, "example.com", DATA, { setFiles });
    expect(setFiles).not.toHaveBeenCalled();
  });

  it("still uploads when the box only lists the accepted types", async () => {
    const setFiles = vi.fn();
    form(`<div class="field"><label>Resume/CV *</label><p>Accepted file types: .pdf, .docx (max 5MB)</p>
      <input type="file" id="resume" style="display:none"></div>`);
    await fillForm(document.body, "example.com", DATA, { setFiles });
    expect(setFiles).toHaveBeenCalledTimes(1);
  });

  it("fires input and change so frameworks see the value", async () => {
    form(`<label for="e">Email</label><input id="e">`);
    const seen: string[] = [];
    const input = document.querySelector("#e")!;
    input.addEventListener("input", () => seen.push("input"));
    input.addEventListener("change", () => seen.push("change"));
    await fillForm(document.body, "example.com", DATA);
    expect(seen).toEqual(["input", "change"]);
  });

  it("reports a missing answer and an answer no option matches", async () => {
    const report = await fillForm(
      form(`<label for="c">City</label><input id="c">
            <label for="w">Are you legally authorized to work here?</label>
            <select id="w"><option>Select</option><option>Citizen</option><option>Permanent resident</option></select>`),
      "example.com",
      DATA,
    );
    expect(report.left.map((f) => [f.label, f.reason])).toEqual([
      ["City", "no_answer"],
      ["Are you legally authorized to work here?", "no_option"],
    ]);
  });

  it("uses a tracking system's field names before labels", async () => {
    form(`<input name="name" placeholder="Your answer"><input name="urls[LinkedIn]">`);
    await fillForm(document.body, "jobs.lever.co", DATA);
    expect((document.querySelector("input[name=name]") as HTMLInputElement).value).toBe("Alex Example");
  });

  it("fills the fields the AI placed afterwards, by id", async () => {
    form(`<label for="x">Employment eligibility status</label><input id="x">`);
    const report = await fillForm(document.body, "example.com", DATA);
    const [left] = report.left;
    expect(left?.reason).toBe("unknown");
    const more = await fillMatched({ [left!.id]: "work_authorization" }, DATA);
    expect((document.querySelector("#x") as HTMLInputElement).value).toBe("Yes");
    expect(more.filled).toEqual([{ label: "Employment eligibility status", key: "work_authorization" }]);
  });

  it("puts a reviewed answer into an empty box or one it filled, never over the user's text", async () => {
    form(`<label for="a">Why do you want to work here?</label><textarea id="a" maxlength="500"></textarea>
      <label for="b">Tell us about a project you're proud of</label><textarea id="b">My own words</textarea>`);
    const report = await fillForm(document.body, "example.com", { ...DATA, custom: [] });
    const [first] = report.left;
    expect(first).toMatchObject({ label: "Why do you want to work here?", maxLength: 500 });
    const a = document.querySelector("#a") as HTMLTextAreaElement;
    expect(fillText(first!.id, "Billing.")).toBe("filled");
    expect(a.value).toBe("Billing.");
    expect(fillText(first!.id, "Billing, edited.")).toBe("filled");
    expect(a.value).toBe("Billing, edited.");
    const b = document.querySelector("#b") as HTMLTextAreaElement;
    expect(fillText(b.getAttribute(FIELD_ATTR)!, "Draft")).toBe("not_empty");
    expect(b.value).toBe("My own words");
    expect(fillText("nope", "x")).toBe("missing");
  });

  it("leaves a box alone once the user has edited what Tailor put in", async () => {
    form(`<label for="a">Why do you want to work here?</label><textarea id="a"></textarea>`);
    const [first] = (await fillForm(document.body, "example.com", { ...DATA, custom: [] })).left;
    const a = document.querySelector("#a") as HTMLTextAreaElement;
    expect(fillText(first!.id, "Billing.")).toBe("filled");
    a.value = "Billing, in my words.";
    expect(fillText(first!.id, "Draft again")).toBe("not_empty");
    expect(a.value).toBe("Billing, in my words.");
  });
});

describe("education answers", () => {
  it("picks a degree by its level", async () => {
    const report = await fillForm(
      form(`<label for="d">Degree</label>
            <select id="d"><option>Select</option><option>Associate's Degree</option><option>Bachelor's Degree</option><option>Master's Degree</option></select>`),
      "example.com",
      { answers: { degree_level: "Bachelors" }, custom: [], files: {} },
    );
    expect(report.filled.map((f) => f.key)).toEqual(["degree_level"]);
    expect((document.querySelector("#d") as HTMLSelectElement).value).toBe("Bachelor's Degree");
  });
});

describe("worked here before", () => {
  const QUESTION = `<fieldset><legend>Have you ever been employed previously by TD Bank or any of its affiliates?</legend>
    <label><input type="radio" name="prev" value="y"> Yes</label>
    <label><input type="radio" name="prev" value="n"> No</label></fieldset>`;
  const saved: FillData = { ...DATA, answers: { former_employee: "No" } };

  it("answers with the saved answer for a company not on the resume", async () => {
    form(QUESTION);
    const report = await fillForm(document.body, "example.com", { ...saved, employers: ["Morningstar DBRS"] });
    expect(report.filled.map((f) => f.key)).toEqual(["former_employee"]);
    expect((document.querySelector("input[value=n]") as HTMLInputElement).checked).toBe(true);
  });

  it("leaves it to the user when the company is on the resume", async () => {
    form(QUESTION);
    const report = await fillForm(document.body, "example.com", { ...saved, employers: ["TD Bank Group"] });
    expect(report.left.map((f) => f.reason)).toEqual(["yours"]);
    expect((document.querySelector("input[value=n]") as HTMLInputElement).checked).toBe(false);
  });

  const MAGNA = `<fieldset><legend>If you are a former MAGNA employee, please select Yes and enter all the applicable information below. If you are not a former MAGNA employee, please select No.</legend>
    <label><input type="radio" name="prev" value="y"> Yes</label>
    <label><input type="radio" name="prev" value="n"> No</label></fieldset>`;

  it("answers No from the resume when nothing is saved and the company isn't on it", async () => {
    form(MAGNA);
    const report = await fillForm(document.body, "example.com", { ...DATA, answers: {}, employers: ["Morningstar DBRS"] });
    expect(report.filled.map((f) => f.key)).toEqual(["former_employee"]);
    expect((document.querySelector("input[value=n]") as HTMLInputElement).checked).toBe(true);
  });

  it("still leaves it to the user when the named company is on the resume", async () => {
    form(MAGNA);
    const report = await fillForm(document.body, "example.com", { ...DATA, answers: {}, employers: ["Magna International"] });
    expect(report.left.map((f) => f.reason)).toEqual(["yours"]);
  });

  it("doesn't guess when the question names no company", async () => {
    form(`<fieldset><legend>Are you a former employee?</legend>
      <label><input type="radio" name="prev" value="y"> Yes</label>
      <label><input type="radio" name="prev" value="n"> No</label></fieldset>`);
    const report = await fillForm(document.body, "example.com", { ...DATA, answers: {}, employers: ["Morningstar DBRS"] });
    expect(report.left.map((f) => f.reason)).toEqual(["no_answer"]);
  });

  it("doesn't guess when what it names isn't a company", async () => {
    form(`<fieldset><legend>Have you worked at a startup before?</legend>
      <label><input type="radio" name="prev" value="y"> Yes</label>
      <label><input type="radio" name="prev" value="n"> No</label></fieldset>`);
    const report = await fillForm(document.body, "example.com", { ...DATA, answers: {}, employers: ["Morningstar DBRS"] });
    expect(report.left.map((f) => f.reason)).toEqual(["no_answer"]);
  });

  it("doesn't guess without the resume's employers", async () => {
    form(MAGNA);
    const report = await fillForm(document.body, "example.com", { ...DATA, answers: {}, employers: [] });
    expect(report.left.map((f) => f.reason)).toEqual(["no_answer"]);
  });
});

describe("phone extension", () => {
  it("never gets the phone number", async () => {
    form(`<label for="p">Phone Number</label><input id="p">
          <label for="x">Phone Extension</label><input id="x">`);
    const report = await fillForm(document.body, "example.com", { ...DATA, answers: { phone: "4165551234" } });
    expect(report.filled.map((f) => f.key)).toEqual(["phone"]);
    expect((document.querySelector("#x") as HTMLInputElement).value).toBe("");
  });
});

describe("work authorization by job country", () => {
  const QUESTION = `<label for="s">Will you now or in the future require visa sponsorship?</label>
    <select id="s"><option value="">Select</option><option>Yes</option><option>No</option></select>`;
  const saved: FillData = {
    ...DATA,
    answers: { needs_sponsorship: "Yes" },
    work_rights: [{ country: "Canada", authorized: "Yes", sponsorship: "No" }],
  };
  const picked = () => (document.querySelector("#s") as HTMLSelectElement).value;

  it("answers with the row for the job's country", async () => {
    form(QUESTION);
    await fillForm(document.body, "example.com", { ...saved, jobCountry: "Canada" });
    expect(picked()).toBe("No");
  });

  it("answers with the anywhere-else answer for a job somewhere else", async () => {
    form(QUESTION);
    await fillForm(document.body, "example.com", { ...saved, jobCountry: "*" });
    expect(picked()).toBe("Yes");
  });

  it("leaves it to the user when the job's country is unknown", async () => {
    form(QUESTION);
    const report = await fillForm(document.body, "example.com", { ...saved, jobCountry: "" });
    expect(report.left.map((f) => f.reason)).toEqual(["job_country"]);
    expect(picked()).toBe("");
  });

  it("uses the plain answers when nothing is kept per country", async () => {
    form(QUESTION);
    await fillForm(document.body, "example.com", { ...DATA, answers: { needs_sponsorship: "Yes" } });
    expect(picked()).toBe("Yes");
  });
});

describe("over N years", () => {
  const QUESTION = `<fieldset><legend>Do you have over 2 years of industry work experience?</legend>
    <label><input type="radio" name="y" value="y"> Yes</label><label><input type="radio" name="y" value="n"> No</label></fieldset>`;
  const pickedFor = async (years: string) => {
    form(QUESTION);
    await fillForm(document.body, "example.com", { ...DATA, answers: { years_experience: years } });
    return (document.querySelector("input:checked") as HTMLInputElement | null)?.value ?? null;
  };

  it("answers from the saved years, and leaves what they can't settle", async () => {
    expect(await pickedFor("3")).toBe("y");
    expect(await pickedFor("1.5")).toBe("n");
    expect(await pickedFor("2")).toBe("n");
    expect(await pickedFor("5+")).toBe("y");
    expect(await pickedFor("2+")).toBeNull();
    expect(await pickedFor("")).toBeNull();
  });
});

describe("helpers", () => {
  it("turns a payload into a PDF file", async () => {
    const file = fileFrom({ name: "a.pdf", base64: btoa("%PDF") });
    expect(file.name).toBe("a.pdf");
    expect(file.type).toBe("application/pdf");
    expect(await file.text()).toBe("%PDF");
  });

  it("only lets the token go to Tailor on this machine", async () => {
    expect(checkBase("http://127.0.0.1:8417/")).toBe("http://127.0.0.1:8417");
    expect(checkBase(" http://localhost:5417 ")).toBe("http://localhost:5417");
    expect(() => checkBase("https://evil.example")).toThrow(/must be/);
    expect(() => checkBase("https://127.0.0.1:8417")).toThrow(/must be/);
  });
});
