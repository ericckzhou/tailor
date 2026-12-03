import { describe, expect, it } from "vitest";
import { answerFor } from "../src/page/answers";
import { classify, customKey } from "../src/page/classify";
import { pickOption } from "../src/page/options";

const text = (label: string, hints = "", autocomplete = "") => classify({ kind: "text", label, hints, autocomplete });

describe("classify", () => {
  it.each([
    ["First Name", "first_name"],
    ["Legal last name", "last_name"],
    ["Preferred First Name", "preferred_name"],
    ["Full name", "full_name"],
    ["Name", "full_name"],
    ["Email address", "email"],
    ["Mobile phone", "phone"],
    ["LinkedIn Profile", "linkedin"],
    ["GitHub URL", "github"],
    ["Portfolio / Website", "website"],
    ["Will you now or in the future require sponsorship for employment visa status?", "needs_sponsorship"],
    ["Are you legally authorized to work in Canada?", "work_authorization"],
    ["Are you at least 18 years of age?", "over_18"],
    ["Are you 18 years or older?", "over_18"],
    ["Are you over the age of 18?", "over_18"],
    ["Are you of legal working age?", "over_18"],
    ["If under age 18, do you have the necessary work permit?", null],
    ["Are you open to relocation?", "willing_to_relocate"],
    ["Desired salary", "salary_expectation"],
    ["When can you start?", "start_date"],
    ["How did you hear about this job?", "how_heard"],
    ["How many years of experience do you have with Python?", "years_experience"],
    ["Current Company", "current_company"],
    ["Current title", "current_title"],
    ["Gender", "gender"],
    ["Location (City)", "location"],
    ["City", "city"],
    ["Degree", "degree_level"],
    ["Highest level of education", "degree_level"],
    ["Discipline", "field_of_study"],
    ["Do you have a degree in Computer Science?", null],
    ["What is your GPA?", "gpa"],
    ["When do you graduate?", "graduation_date"],
    ["Are you Hispanic/Latino?", "hispanic_latino"],
    ["Race", "race"],
    ["Veteran Status", "veteran"],
    ["Disability Status", "disability"],
    ["Address line 1", "address"],
    ["City", "city"],
    ["State / Province", "region"],
    ["ZIP code", "postal_code"],
    ["Country", "country"],
    ["Current location", "location"],
    [
      "Have you ever been employed previously by TD Bank or any of its affiliates, or a company that was acquired by or merged with TD Bank?",
      "former_employee",
    ],
    ["Have you worked for Acme before?", "former_employee"],
    ["Are you a former employee?", "former_employee"],
    [
      "If you are a former MAGNA employee, please select Yes and enter all the applicable information below. If you are not a former MAGNA employee, please select No.",
      "former_employee",
    ],
    ["Are you an ex-employee of Acme?", "former_employee"],
    ["Phone Extension", "phone_extension"],
    ["Ext.", "phone_extension"],
    ["Phone Device Type", "phone_type"],
    ["Please indicate your most recent GPA", "gpa"],
    ["Please select and confirm your graduation date", "graduation_date"],
    ["How many software engineering or closely related technical internships have you completed", "internship_count"],
    ["Do you have over 2 years of industry work experience (non-internship experience)?", "years_over"],
    ["Country Phone Code", "phone_code"],
  ])("%s -> %s", (label, key) => {
    expect(text(label)).toBe(key);
  });

  it("leaves what it doesn't know, and a second address line", () => {
    expect(text("Tell us about a project you're proud of")).toBeNull();
    expect(text("Have you ever worked in a fast-paced environment?")).toBeNull();
    expect(text("Have you worked with React before?")).toBeNull();
    expect(text("Address line 2")).toBeNull();
  });

  it("uses autocomplete and then the field name", () => {
    expect(text("Your answer", "", "section-x given-name")).toBe("first_name");
    expect(text("", "candidate email")).toBe("email");
  });

  it("matches custom questions asked a little differently", () => {
    const questions = ["Why do you want to work at our company?"];
    expect(text("Why do you want to work at our company", "", "")).toBeNull(); // no questions given
    expect(classify({ kind: "textarea", label: "Why do you want to work at this company?", hints: "", autocomplete: "" }, questions)).toBe("custom:0");
    expect(customKey("Describe a conflict at work", questions)).toBeNull();
  });

  it("tells resumes from cover letters on file inputs", () => {
    const file = (label: string, hints = "") => classify({ kind: "file", label, hints, autocomplete: "" });
    expect(file("Resume/CV")).toBe("resume");
    expect(file("Attach", "cover letter")).toBe("cover_letter");
    expect(file("Transcript")).toBeNull();
  });
});

describe("pickOption", () => {
  it("matches exactly, then yes/no by their first word", () => {
    expect(pickOption(["Select...", "Yes", "No"], "no")).toBe(2);
    expect(pickOption(["--", "Yes, I am authorized", "No, I am not"], "Yes")).toBe(1);
    expect(pickOption(["Maybe"], "Yes")).toBe(-1);
  });

  it("knows a place's short and long names", () => {
    expect(pickOption(["Alberta", "Ontario", "Quebec"], "ON")).toBe(1);
    expect(pickOption(["AB", "ON"], "Ontario")).toBe(1);
    expect(pickOption(["Canada", "United Kingdom", "United States of America"], "USA")).toBe(2);
    expect(pickOption(["Canada (+1)", "France (+33)"], "Canada")).toBe(0);
  });

  it("never picks Female for Male", () => {
    expect(pickOption(["Female", "Male", "Non-binary"], "Male")).toBe(1);
    expect(pickOption(["Female", "Non-binary"], "Male")).toBe(-1);
  });

  it("finds any way of declining", () => {
    expect(pickOption(["Yes", "No", "I don't wish to answer"], "Decline to self-identify")).toBe(2);
  });

  it("matches whole words either way round", () => {
    expect(pickOption(["I am not a protected veteran", "I identify as a protected veteran"], "not a protected veteran")).toBe(0);
    expect(pickOption(["United States", "Canada"], "Toronto, Ontario, Canada")).toBe(1);
    expect(pickOption(["Yes"], "")).toBe(-1);
  });

  it("reads No as the one option that says not, and Yes as the one that doesn't", () => {
    const veteran = ["I am not a protected veteran", "I identify as one or more of the classifications of a protected veteran", "I don't wish to answer"];
    expect(pickOption(veteran, "No")).toBe(0);
    expect(pickOption(veteran, "Yes")).toBe(1);
    expect(pickOption(["I am not sure", "I do not know"], "No")).toBe(-1);
  });

  it("picks a part of a longer answer: East Asian picks Asian", () => {
    const race = ["American Indian or Alaskan Native", "Asian", "Black or African American", "White", "Two or More Races"];
    expect(pickOption(race, "East Asian")).toBe(1);
  });

  it("puts a number in the range that holds it", () => {
    const gpa = ["Below 2.5", "2.5 - 2.99", "3.0 - 3.49", "3.5 - 4.0"];
    expect(pickOption(gpa, "3.05")).toBe(2);
    expect(pickOption(gpa, "3.8/4.0")).toBe(3);
    expect(pickOption(gpa, "2.1")).toBe(0);
    expect(pickOption(["3.5+", "3.0-3.49", "Less than 3.0"], "3.7")).toBe(0);
    expect(pickOption(["3.0", "3.00"], "3.00")).toBe(1);
    expect(pickOption(["2.9", "3.00", "3.1"], "3.0")).toBe(1);
  });

  it("picks the closest option when none holds the number, the lower one on a tie", () => {
    expect(pickOption(["2.9", "3.0", "3.1", "3.2"], "3.05")).toBe(1);
    expect(pickOption(["2.9", "3.0", "3.1", "3.2"], "3.08")).toBe(2);
    expect(pickOption(["3.0/4.0", "3.3/4.0", "3.7/4.0"], "3.05/4")).toBe(0);
    expect(pickOption(["Select One", "2.0", "2.5", "3.0", "3.5", "4.0", "Not applicable"], "3.05")).toBe(3);
    expect(pickOption(["Under 3.0", "3.25 - 3.5", "3.5+"], "3.1")).toBe(0);
  });

  it("picks nothing for a number outside everything the options cover", () => {
    expect(pickOption(["70 - 79%", "80 - 89%", "90 - 100%"], "3.05")).toBe(-1);
    expect(pickOption(["3.0", "3.5", "4.0"], "2.5")).toBe(-1);
  });

  it("matches a date by month, then season, then year", () => {
    expect(pickOption(["July 2024", "August 2024"], "Aug 2024")).toBe(1);
    expect(pickOption(["Spring 2024", "Summer 2024", "Fall 2024"], "Aug 2024")).toBe(1);
    expect(pickOption(["Fall 2025", "Winter 2026"], "December 2025")).toBe(0);
    expect(pickOption(["2023", "2024", "2025"], "Aug 2024")).toBe(1);
    expect(pickOption(["2025", "2026"], "Aug 2024")).toBe(-1);
    expect(pickOption(["May 2027", "Dec 2027"], "2027-05")).toBe(0);
  });

  it("matches a date inside a span of months, and a past one as already graduated", () => {
    const terms = ["Sept - Dec 2026", "Jan - April 2027", "May - Aug 2027", "Sept - Dec 2027", "Already Graduated", "Other"];
    expect(pickOption(terms, "April 2027")).toBe(1);
    expect(pickOption(terms, "2027-06")).toBe(2);
    expect(pickOption(terms, "Aug 2024")).toBe(4);
    expect(pickOption(terms, "Aug 2030")).toBe(-1);
  });

  it("takes the nearer range for a number that falls between ranges", () => {
    expect(pickOption(["3.6 - 4.0", "3.1 - 3.5", "3.0 or under"], "3.05")).toBe(2);
    expect(pickOption(["3.6 - 4.0", "3.1 - 3.5", "3.0 or under"], "3.08")).toBe(1);
    expect(pickOption(["3.6 - 4.0", "3.1 - 3.5", "3.0 or under"], "3.0")).toBe(2);
  });

  it("matches a place part by part, short names included", () => {
    const places = ["Toronto, Ohio, United States", "Toronto, Ontario, Canada", "Toronto Island, Ontario, Canada"];
    expect(pickOption(places, "Toronto, ON, Canada")).toBe(1);
    expect(pickOption(places, "Toronto, ON")).toBe(1);
  });
});

describe("answerFor", () => {
  const data = {
    answers: { first_name: "Alex", last_name: "Example", city: "Toronto", region: "ON", email: " a@b.c " },
    custom: [{ question: "Why?", answer: "Because." }],
  };

  it("builds names and places and reads custom answers", () => {
    expect(answerFor("full_name", data)).toBe("Alex Example");
    expect(answerFor("location", data)).toBe("Toronto, ON");
    expect(answerFor("email", data)).toBe("a@b.c");
    expect(answerFor("custom:0", data)).toBe("Because.");
    expect(answerFor("custom:9", data)).toBe("");
    expect(answerFor("phone", data)).toBe("");
  });
});
