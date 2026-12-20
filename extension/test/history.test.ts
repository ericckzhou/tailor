import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WAIT } from "../src/page/dom";
import { fillForm, type FillData } from "../src/page/fill";
import { pickDegree, type History } from "../src/page/history";
import { comboBox, listButton, searchPrompt } from "./fakes";

const HISTORY: History = {
  jobs: [
    {
      title: "Software Developer",
      company: "Northwind Research",
      location: "Toronto, ON",
      start: "2024-05",
      end: null,
      current: true,
      description: "- Built the pricing service\n- Cut build time in half",
    },
    { title: "Intern", company: "Acme", location: "", start: "2022-01", end: "2022-08", current: false, description: "" },
  ],
  schools: [
    { school: "University of Toronto", degree: "BASc", field: "Computer Engineering", location: "", start: "2019-09", end: "2024-04" },
  ],
  skills: ["JavaScript", "Python", "Haskell"],
};

const DATA: FillData = {
  answers: { email: "alex@example.com", current_company: "Northwind Research" },
  custom: [],
  files: {},
  history: HISTORY,
};

const saved = { ...WAIT };
beforeEach(() => {
  Object.assign(WAIT, { open: 200, settle: 20, poll: 5 });
  document.body.innerHTML = "";
});
afterEach(() => Object.assign(WAIT, saved));

let entryCount = 0;

function dates(prefix: string, label: string, monthToo = true): string {
  return `<div data-automation-id="formField-${prefix}"><label>${label}</label>
    ${monthToo ? `<input data-automation-id="dateSectionMonth-input" aria-label="Month">` : ""}
    <input data-automation-id="dateSectionYear-input" aria-label="Year"></div>`;
}

/** A Workday-style section: a heading, entries added one at a time by the Add button. */
function section(title: string, addEntry: (entry: HTMLElement) => void): HTMLElement {
  const group = document.createElement("div");
  group.setAttribute("role", "group");
  group.innerHTML = `<h3>${title}</h3><div class="entries"></div><button type="button" data-automation-id="add-button">Add</button>`;
  const add = group.querySelector<HTMLButtonElement>("[data-automation-id=add-button]")!;
  add.addEventListener("click", () => {
    entryCount += 1;
    const entry = document.createElement("div");
    entry.innerHTML = `<h4>${title} ${entryCount}</h4>`;
    group.querySelector(".entries")!.append(entry);
    addEntry(entry);
    add.textContent = "Add Another";
  });
  document.body.append(group);
  return group;
}

function workExperience(entry: HTMLElement): void {
  const n = entryCount;
  entry.insertAdjacentHTML(
    "beforeend",
    `<label for="t${n}">Job Title*</label><input id="t${n}">
     <label for="c${n}">Company*</label><input id="c${n}">
     <label for="l${n}">Location</label><input id="l${n}">
     <label><input type="checkbox" id="cur${n}"> I currently work here</label>
     ${dates(`start${n}`, "From")}<div class="to">${dates(`end${n}`, "To")}</div>
     <label for="d${n}">Role Description</label><textarea id="d${n}"></textarea>`,
  );
  entry.querySelector(`#cur${n}`)!.addEventListener("change", (e) => {
    (entry.querySelector(".to") as HTMLElement).style.display = (e.target as HTMLInputElement).checked ? "none" : "";
  });
}

function education(entry: HTMLElement): void {
  const n = entryCount;
  entry.insertAdjacentHTML("beforeend", `<label for="s${n}">School or University*</label><input id="s${n}">`);
  listButton(`deg${n}`, "Degree", ["Bachelors", "Bachelors - Honours", "Masters"], { into: entry });
  searchPrompt(entry, `fos${n}`, "Field of Study", ["Computer Engineering", "Computer Science"]);
  entry.insertAdjacentHTML("beforeend", dates(`ey${n}`, "From", false) + dates(`ly${n}`, "To", false));
  entry.insertAdjacentHTML("beforeend", `<label for="gpa${n}">Overall Result (GPA)</label><input id="gpa${n}">`);
}

function page(): void {
  entryCount = 0;
  document.body.innerHTML = `<div><h3>Contact</h3><label for="email">Email</label><input id="email" type="email"></div>`;
  section("Work Experience", workExperience);
  section("Education", education);
  const skills = document.createElement("div");
  skills.innerHTML = "<h3>Skills</h3>";
  document.body.append(skills);
  searchPrompt(skills, "skills", "Type to Add Skills", ["JavaScript", "JavaScript API", "Python", "Python 3"]);
}

const value = (sel: string) => (document.querySelector(sel) as HTMLInputElement).value;

describe("experience step", () => {
  it("adds each job and school, fills their dates, and adds skills by exact name only", async () => {
    page();
    const report = await fillForm(document.body, "td.wd3.myworkdayjobs.com", DATA);

    expect(value("#email")).toBe("alex@example.com");
    expect(value("#t1")).toBe("Software Developer");
    expect(value("#c1")).toBe("Northwind Research");
    expect(value("#d1")).toBe("- Built the pricing service\n- Cut build time in half");
    expect((document.querySelector("#cur1") as HTMLInputElement).checked).toBe(true);
    const start1 = document.querySelectorAll("[data-automation-id^='formField-start1'] input");
    expect([...start1].map((i) => (i as HTMLInputElement).value)).toEqual(["05", "2024"]);
    expect(value("[data-automation-id='formField-end1'] [data-automation-id='dateSectionYear-input']")).toBe("");

    expect(value("#t2")).toBe("Intern");
    expect(value("#c2")).toBe("Acme");
    expect((document.querySelector("#cur2") as HTMLInputElement).checked).toBe(false);
    expect(value("[data-automation-id='formField-end2'] [data-automation-id='dateSectionMonth-input']")).toBe("08");

    expect(value("#s3")).toBe("University of Toronto");
    expect(document.querySelector("#deg3")!.textContent).toBe("Bachelors");
    expect(document.querySelector("[data-automation-id='formField-fos3'] [data-automation-id=selectedItem]")!.textContent).toBe(
      "Computer Engineering",
    );
    expect(value("[data-automation-id='formField-ey3'] input")).toBe("2019");
    expect(value("[data-automation-id='formField-ly3'] input")).toBe("2024");

    const skills = [...document.querySelectorAll("[data-automation-id='formField-skills'] [data-automation-id=selectedItem]")];
    expect(skills.map((s) => s.textContent)).toEqual(["JavaScript", "Python"]);

    expect(report.added).toEqual([
      "Software Developer at Northwind Research",
      "Intern at Acme",
      "University of Toronto",
      "Skills: JavaScript, Python",
    ]);
    expect(report.problems).toEqual(["Skills the list doesn't have by that name: Haskell"]);
    // An old job's Company box is never mistaken for the "current company" answer.
    expect(report.filled.map((f) => f.key)).toEqual(["email"]);
  });

  it("keeps a job the page already lists, fills its empty boxes, and fills the second one into a new entry", async () => {
    page();
    document.querySelector<HTMLButtonElement>("[data-automation-id=add-button]")!.click();
    (document.querySelector("#t1") as HTMLInputElement).value = "Developer";
    (document.querySelector("#c1") as HTMLInputElement).value = "Northwind";
    const report = await fillForm(document.body, "example.com", { ...DATA, history: { ...HISTORY, schools: [], skills: [] } });
    expect(value("#t1")).toBe("Developer");
    expect(value("#c1")).toBe("Northwind");
    expect(value("#d1")).toBe(HISTORY.jobs[0]!.description);
    expect(value("#l1")).toBe("Toronto, ON");
    // The page's own answer to "I currently work here" stands.
    expect((document.querySelector("#cur1") as HTMLInputElement).checked).toBe(false);
    expect(value("#c2")).toBe("Acme");
    expect(document.querySelector("#t3")).toBeNull();
    expect(report.added).toEqual(["Software Developer at Northwind Research: filled what was empty", "Intern at Acme"]);
  });

  it("fills the description of a job copied in from the resume without changing its other boxes", async () => {
    page();
    document.querySelector<HTMLButtonElement>("[data-automation-id=add-button]")!.click();
    const set = (sel: string, v: string) => ((document.querySelector(sel) as HTMLInputElement).value = v);
    set("#t1", "Software Engineer Intern");
    set("#c1", "Northwind Research");
    set("#l1", "Toronto, ON, Canada");
    const jobs = [{ ...HISTORY.jobs[0]!, title: "Software Engineer Intern", current: false, end: "2022-04" }];
    await fillForm(document.body, "example.com", { ...DATA, history: { jobs, schools: [], skills: [] } });
    expect(value("#d1")).toBe(HISTORY.jobs[0]!.description);
    expect(value("#l1")).toBe("Toronto, ON, Canada");
    expect(value("#t1")).toBe("Software Engineer Intern");
  });

  it("leaves the description box so a page that saves on blur (Workday) keeps it", async () => {
    page();
    // React's onBlur listens for focusout at the root, not for a non-bubbling blur.
    let saved = "";
    document.addEventListener("focusout", (e) => {
      if ((e.target as HTMLElement).id === "d1") saved = (e.target as HTMLTextAreaElement).value;
    });
    await fillForm(document.body, "example.com", { ...DATA, history: { ...HISTORY, schools: [], skills: [] } });
    expect(saved).toBe(HISTORY.jobs[0]!.description);
  });

  it("leaves a listed entry alone when it can't tell which of two roles at that company it is", async () => {
    page();
    document.querySelector<HTMLButtonElement>("[data-automation-id=add-button]")!.click();
    (document.querySelector("#t1") as HTMLInputElement).value = "Staff Engineer";
    (document.querySelector("#c1") as HTMLInputElement).value = "Acme";
    const jobs = [
      { ...HISTORY.jobs[1]!, title: "Senior Developer", description: "- Led things" },
      { ...HISTORY.jobs[1]!, title: "Developer", description: "- Did things" },
    ];
    await fillForm(document.body, "example.com", { ...DATA, history: { jobs, schools: [], skills: [] } });
    expect(value("#d1")).toBe("");
  });

  it("adds a second role at the same company when the page lists only one of them", async () => {
    page();
    document.querySelector<HTMLButtonElement>("[data-automation-id=add-button]")!.click();
    (document.querySelector("#t1") as HTMLInputElement).value = "Senior Developer";
    (document.querySelector("#c1") as HTMLInputElement).value = "Acme";
    const jobs = [
      { ...HISTORY.jobs[1]!, title: "Senior Developer", start: "2023-01", end: null, current: true },
      { ...HISTORY.jobs[1]!, title: "Developer", start: "2021-01", end: "2022-12" },
    ];
    const report = await fillForm(document.body, "example.com", { ...DATA, history: { jobs, schools: [], skills: [] } });
    expect(value("#t1")).toBe("Senior Developer");
    expect(value("#t2")).toBe("Developer");
    expect(value("#c2")).toBe("Acme");
    expect(report.added).toEqual(["Senior Developer at Acme: filled what was empty", "Developer at Acme"]);
  });

  it("uses the saved degree level and field of study for the first school", async () => {
    page();
    await fillForm(document.body, "example.com", {
      ...DATA,
      answers: { degree_level: "Bachelors - Honours", field_of_study: "Computer Science" },
      history: { ...HISTORY, jobs: [], skills: [] },
    });
    expect(document.querySelector("#deg1")!.textContent).toBe("Bachelors - Honours");
    expect(document.querySelector("[data-automation-id=selectedItem]")!.textContent).toBe("Computer Science");
  });

  it("puts the saved GPA in the first school only", async () => {
    page();
    const schools = [...HISTORY.schools, { ...HISTORY.schools[0]!, school: "Seneca College", degree: "Diploma", field: "" }];
    await fillForm(document.body, "example.com", {
      ...DATA,
      answers: { gpa: "3.0/4" },
      history: { jobs: [], schools, skills: [] },
    });
    expect(value("#gpa1")).toBe("3.0/4");
    expect(value("#gpa2")).toBe("");
  });

  it("leaves the GPA box empty without a saved GPA", async () => {
    page();
    await fillForm(document.body, "example.com", { ...DATA, answers: {}, history: { ...HISTORY, jobs: [], skills: [] } });
    expect(value("#gpa1")).toBe("");
  });
});

describe("Greenhouse education", () => {
  /** Greenhouse's block: a plain <p> heading, react-select dropdowns, and a number box for the year. */
  function greenhouseEducation(): void {
    document.body.innerHTML = `<label for="email">Email</label><input id="email" type="email">
      <div class="education--container"><div class="education--form">
        <div class="education--header"><p class="body body--medium">Education</p></div>
        <div class="education--half-width-container"><div class="education--date-container dates"></div></div>
      </div><button class="add-another-button" type="button">Add another</button></div>`;
    const fields = document.querySelector<HTMLElement>(".education--form")!;
    const dates = document.querySelector<HTMLElement>(".dates")!;
    const half = fields.querySelector(".education--half-width-container")!;
    half.remove();
    comboBox("School", ["Toronto Metropolitan University", "University of Toronto", "York University"], { id: "school--0", into: fields });
    comboBox("Degree", ["Associate's Degree", "Bachelor's Degree", "Master's Degree"], { id: "degree--0", into: fields });
    comboBox("Discipline", ["Computer Engineering", "Computer Science"], { id: "discipline--0", into: fields });
    fields.append(half);
    comboBox("End date month", ["January", "February", "March", "April", "May", "June", "July", "August"], { id: "end-month--0", into: dates });
    dates.insertAdjacentHTML(
      "beforeend",
      `<div><label id="end-year--0-label" for="end-year--0">End date year</label>
        <input id="end-year--0" aria-label="End date year" type="number"></div>`,
    );
  }

  it("finds the block by its plain heading and fills the school, its end month and end year", async () => {
    greenhouseEducation();
    const report = await fillForm(document.body, "job-boards.greenhouse.io", {
      ...DATA,
      answers: { degree_level: "Bachelors", field_of_study: "Computer Science" },
      history: { ...HISTORY, jobs: [], skills: [] },
    });
    const chosen = Array.from(document.querySelectorAll(".select__single-value"), (v) => v.textContent);
    expect(chosen).toEqual(["University of Toronto", "Bachelor's Degree", "Computer Science", "April"]);
    expect((document.querySelector("#end-year--0") as HTMLInputElement).value).toBe("2024");
    expect(report.added).toEqual(["University of Toronto"]);
  });
});

describe("pickDegree", () => {
  const options = ["High School", "Bachelors", "Bachelors - Honours", "Masters", "Doctorate"];
  it.each([
    ["Bachelor of Applied Science", "Bachelors"],
    ["BSc", "Bachelors"],
    ["Honours Bachelor of Science", "Bachelors - Honours"],
    ["MSc", "Masters"],
    ["PhD", "Doctorate"],
    ["Masters", "Masters"],
  ])("%s -> %s", (degree, option) => {
    expect(options[pickDegree(options, degree)]).toBe(option);
  });

  it("picks nothing for a degree it can't place", () => {
    expect(pickDegree(options, "Certificate in Welding")).toBe(-1);
  });
});
