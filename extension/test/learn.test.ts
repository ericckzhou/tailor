import { beforeEach, describe, expect, it } from "vitest";
import { typedAnswers, watchTyped } from "../src/page/learn";

const FORM = `
  <form>
    <label for="first_name">First Name</label><input id="first_name" value="Alex">
    <label for="email">Email</label><input id="email" type="email" value="alex@example.com">
    <div><label>Resume/CV</label><input type="file" id="resume"></div>
    <label for="q1">What's your favourite data structure?</label><input id="q1" value="A trie">
    <label for="q2">Why do you want to work here?</label><textarea id="q2">The mission.</textarea>
    <label for="q3">Describe a project you are proud of</label><textarea id="q3">Pal, my local assistant.</textarea>
    <label for="q4">Preferred office</label>
    <select id="q4"><option value="">Please select</option><option value="t">Toronto</option><option value="m">Montreal</option></select>
    <label for="q5">Shift preference</label>
    <select id="q5"><option value="">Please select</option><option value="d">Day</option></select>
    <fieldset><legend>Are you open to travel?</legend>
      <label><input type="radio" name="travel" value="y" checked> Yes</label>
      <label><input type="radio" name="travel" value="n"> No</label>
    </fieldset>
    <label for="q6">Anything else?</label><input id="q6" value="">
  </form>`;

describe("typedAnswers", () => {
  beforeEach(() => {
    document.body.innerHTML = FORM;
    (document.getElementById("q4") as HTMLSelectElement).value = "t";
  });

  it("offers the custom questions the user answered, not the standard fields", () => {
    const found = typedAnswers(document, "example.com", []);
    expect(found.map((f) => [f.question, f.answer])).toEqual([
      ["What's your favourite data structure?", "A trie"],
      ["Why do you want to work here?", "The mission."],
      ["Describe a project you are proud of", "Pal, my local assistant."],
      ["Preferred office", "Toronto"],
      ["Are you open to travel?", "Yes"],
    ]);
    expect(found.find((f) => f.question === "Preferred office")?.long).toBe(false);
    expect(found.find((f) => f.question === "Why do you want to work here?")?.long).toBe(true);
  });

  it("leaves out answers already saved as they are, and marks a changed one", () => {
    const custom = [
      { question: "Why do you want to work here?", answer: "The mission." },
      { question: "What's your favourite data structure?", answer: "A heap" },
    ];
    const found = typedAnswers(document, "example.com", custom);
    expect(found.map((f) => f.question)).not.toContain("Why do you want to work here?");
    const changed = found.find((f) => f.question === "What's your favourite data structure?");
    expect(changed).toMatchObject({ answer: "A trie", replaces: "What's your favourite data structure?" });
  });
});

describe("watchTyped", () => {
  beforeEach(() => {
    document.body.innerHTML = FORM;
  });

  it("saves a short answer when the user leaves the field, once, and skips paragraphs", async () => {
    const sent: { question: string; answer: string }[] = [];
    const stop = watchTyped(document, [], "f", (a) => sent.push(a), 0);
    const office = document.getElementById("q4") as HTMLSelectElement;
    office.value = "m";
    office.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    expect(sent).toEqual(
      expect.arrayContaining([
        { question: "Preferred office", answer: "Montreal" },
        { question: "What's your favourite data structure?", answer: "A trie" },
      ]),
    );
    expect(sent.map((a) => a.question)).not.toContain("Why do you want to work here?");
    const count = sent.length;
    office.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    expect(sent).toHaveLength(count); // nothing new
    stop();
    office.value = "t";
    office.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    expect(sent).toHaveLength(count); // stopped
  });
});
