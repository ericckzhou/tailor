import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WAIT } from "../src/page/dom";
import { collectFields } from "../src/page/fields";
import { fillForm, type FillData } from "../src/page/fill";
import { comboBox, listButton, searchPrompt } from "./fakes";

const DATA: FillData = {
  answers: { country: "Canada", region: "Ontario", how_heard: "LinkedIn", first_name: "Alex" },
  custom: [],
  files: {},
};

const saved = { ...WAIT };
beforeEach(() => {
  Object.assign(WAIT, { open: 200, settle: 30, poll: 5 });
  document.body.innerHTML = "";
});
afterEach(() => Object.assign(WAIT, saved));

describe("custom dropdowns", () => {
  it("reads a list button's question from its label, not its current choice", () => {
    listButton("country", "Country", ["Canada"]);
    const [field] = collectFields(document.body);
    expect(field).toMatchObject({ kind: "choice", label: "Country", required: true });
  });

  it("opens a list button, picks the matching option and fills the fields it reveals", async () => {
    listButton("country", "Country", ["Brazil", "Canada", "Chile"], {
      onPick: () => listButton("region", "Province or Territory", ["Alberta", "Ontario", "Quebec"]),
    });
    const report = await fillForm(document.body, "example.com", DATA);
    expect(document.querySelector("#country")!.textContent).toBe("Canada");
    expect(document.querySelector("#region")!.textContent).toBe("Ontario");
    expect(report.filled.map((f) => f.key)).toEqual(["country", "region"]);
    expect(document.querySelectorAll("[role=listbox]")).toHaveLength(0);
  });

  it("waits for a list that draws late", async () => {
    listButton("country", "Country", ["Canada"], { delay: 40 });
    const report = await fillForm(document.body, "example.com", DATA);
    expect(report.filled).toEqual([{ label: "Country", key: "country" }]);
  });

  it("closes the list and reports when no option says the same", async () => {
    listButton("country", "Country", ["France", "Germany"]);
    const report = await fillForm(document.body, "example.com", DATA);
    expect(report.left.map((f) => [f.label, f.reason])).toEqual([["Country", "no_option"]]);
    expect(document.querySelectorAll("[role=listbox]")).toHaveLength(0);
    expect(document.querySelector("#country")!.textContent).toBe("Select One");
  });

  it("keeps a choice already made", async () => {
    listButton("country", "Country", ["Canada", "France"]);
    document.querySelector("#country")!.textContent = "France";
    const report = await fillForm(document.body, "example.com", DATA);
    expect(report.kept).toBe(1);
    expect(document.querySelector("#country")!.textContent).toBe("France");
  });

  it("searches a Workday prompt with Enter and picks the result", async () => {
    searchPrompt(document.body, "src", "How Did You Hear About Us?", ["Indeed", "LinkedIn", "LinkedIn Ads", "Referral"]);
    const [field] = collectFields(document.body);
    expect(field).toMatchObject({ kind: "multi", label: "How Did You Hear About Us?" });
    const report = await fillForm(document.body, "example.com", DATA);
    expect(report.filled).toEqual([{ label: "How Did You Hear About Us?", key: "how_heard" }]);
    expect(document.querySelector("[data-automation-id=selectedItem]")!.textContent).toBe("LinkedIn");
  });

  it("waits past a Workday prompt's default list for its slower search results", async () => {
    searchPrompt(document.body, "src", "How Did You Hear About Us?", ["Indeed", "LinkedIn", "Referral"], {
      opening: ["Career Fair", "Indeed"],
      delay: 60,
    });
    const report = await fillForm(document.body, "example.com", DATA);
    expect(report.filled).toEqual([{ label: "How Did You Hear About Us?", key: "how_heard" }]);
    expect(document.querySelector("[data-automation-id=selectedItem]")!.textContent).toBe("LinkedIn");
  });

  it("types into a combobox, picks the option and clears what it typed when none matches", async () => {
    comboBox("Country", ["Canada", "Cameroon"]);
    expect((await fillForm(document.body, "example.com", DATA)).filled.map((f) => f.key)).toEqual(["country"]);
    expect(document.querySelector(".select__single-value")!.textContent).toBe("Canada");

    document.body.innerHTML = "";
    comboBox("Country", ["France"]);
    const report = await fillForm(document.body, "example.com", DATA);
    expect(report.left.map((f) => f.reason)).toEqual(["no_option"]);
    expect((document.querySelector("#cb") as HTMLInputElement).value).toBe("");
    expect(document.querySelector("[role=option]")).toBeNull();
  });

  it("reads the whole list before typing, so an option worded differently still matches", async () => {
    const data: FillData = { answers: { race: "East Asian", veteran: "No" }, custom: [], files: {} };
    comboBox("Please identify your race", ["American Indian or Alaskan Native", "Asian", "White", "Decline To Self Identify"]);
    comboBox("Veteran Status", ["I am not a protected veteran", "I identify as a protected veteran", "I don't wish to answer"], { id: "vet" });
    const report = await fillForm(document.body, "example.com", data);
    expect(report.filled.map((f) => f.key)).toEqual(["race", "veteran"]);
    expect(Array.from(document.querySelectorAll(".select__single-value"), (v) => v.textContent)).toEqual([
      "Asian",
      "I am not a protected veteran",
    ]);
    expect(document.querySelector("[role=option]")).toBeNull();
  });

  it("searches a place box by the city when the whole place finds nothing", async () => {
    const data: FillData = { answers: { city: "Toronto", region: "ON", country: "Canada" }, custom: [], files: {} };
    const places = ["Toronto, Ohio, United States", "Toronto, Ontario, Canada"];
    comboBox("Location (City)", [], { search: (typed) => places.filter((p) => p.startsWith(typed)) });
    const report = await fillForm(document.body, "example.com", data);
    expect(report.filled.map((f) => f.key)).toEqual(["location"]);
    expect(document.querySelector(".select__single-value")!.textContent).toBe("Toronto, Ontario, Canada");
  });
});
