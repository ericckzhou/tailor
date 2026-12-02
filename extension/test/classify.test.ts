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
    ["Are you open to relocation?", "willing_to_relocate"],
    ["Desired salary", "salary_expectation"],
    ["When can you start?", "start_date"],
    ["How did you hear about this job?", "how_heard"],
    ["How many years of experience do you have with Python?", "years_experience"],
    ["Current Company", "current_company"],
    ["Current title", "current_title"],
    ["Gender", "gender"],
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
    ["Phone Device Type", "phone_type"],
    ["Country Phone Code", "phone_code"],
  ])("%s -> %s", (label, key) => {
    expect(text(label)).toBe(key);
  });

  it("leaves what it doesn't know, and a second address line", () => {
    expect(text("Tell us about a project you're proud of")).toBeNull();
    expect(text("Have you ever worked in a fast-paced environment?")).toBeNull();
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
