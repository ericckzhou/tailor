import { describe, expect, it } from "vitest";
import { pickRace } from "../src/page/race";

const US = [
  "Select One",
  "American Indian or Alaska Native (United States of America)",
  "Asian (Not Hispanic or Latino) (United States of America)",
  "Black or African American (United States of America)",
  "Hispanic or Latino (United States of America)",
  "Native Hawaiian or Other Pacific Islander (United States of America)",
  "Two or More Races (United States of America)",
  "White (Not Hispanic or Latino) (United States of America)",
  "I do not wish to answer.",
];
const CANADA = ["East Asian", "South Asian", "Southeast Asian", "West Asian", "Black", "White", "Prefer not to say"];

describe("pickRace", () => {
  it("picks the exact option when the form has it", () => {
    expect(pickRace(CANADA, "East Asian")).toBe(0);
    expect(pickRace(CANADA, "Southeast Asian")).toBe(2);
  });

  it.each([
    ["East Asian", 2],
    ["South Asian", 2],
    ["Southeast Asian", 2],
    ["Chinese", 2],
    ["Korean", 2],
    ["Indian", 2],
    ["Filipino", 2],
    ["European", 7],
    ["Caribbean", 3],
    ["Latina", 4],
  ])("falls back from %s to the broader US category", (answer, index) => {
    expect(pickRace(US, answer)).toBe(index);
  });

  it("maps a country's people to their region on a form that splits Asia up", () => {
    expect(pickRace(CANADA, "Chinese")).toBe(0);
    expect(pickRace(CANADA, "Pakistani")).toBe(1);
    expect(pickRace(CANADA, "Vietnamese")).toBe(2);
  });

  it("never takes another region's option for a broad answer", () => {
    expect(pickRace(["East Asian", "South Asian", "White"], "Asian")).toBe(-1);
    expect(pickRace(["South Asian", "White"], "East Asian")).toBe(-1);
  });

  it("does not read American Indian as South Asian", () => {
    expect(pickRace(CANADA, "American Indian")).toBe(-1);
    expect(pickRace(US, "American Indian")).toBe(1);
  });

  it("leaves an answer with no clear broader category unmatched", () => {
    expect(pickRace(US, "Middle Eastern")).toBe(-1);
  });

  it("still declines when the answer says so", () => {
    expect(pickRace(US, "Decline to answer")).toBe(8);
  });
});
