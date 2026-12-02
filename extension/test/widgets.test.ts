import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WAIT } from "../src/page/dom";
import { collectFields } from "../src/page/fields";
import { fillForm, type FillData } from "../src/page/fill";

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

/** A Workday-style list button: options only exist once it is clicked, in a list at the end of the page. */
function listButton(id: string, label: string, options: string[], { delay = 0, onPick = (_: string) => {} } = {}): void {
  const field = document.createElement("div");
  field.setAttribute("data-automation-id", `formField-${id}`);
  field.innerHTML = `<label for="${id}">${label}<abbr>*</abbr></label>
    <button type="button" id="${id}" aria-haspopup="listbox" aria-expanded="false"
      aria-label="${label} Select One Required">Select One</button>`;
  document.body.append(field);
  const button = field.querySelector("button")!;
  button.addEventListener("click", () => {
    const draw = () => {
      const list = document.createElement("ul");
      list.setAttribute("role", "listbox");
      for (const text of options) {
        const li = document.createElement("li");
        li.setAttribute("role", "option");
        li.innerHTML = `<div data-automation-label="${text}">${text}</div>`;
        li.addEventListener("click", () => {
          button.textContent = text;
          button.setAttribute("aria-label", `${label} ${text} Required`);
          button.setAttribute("aria-expanded", "false");
          list.remove();
          onPick(text);
        });
        list.append(li);
      }
      document.body.append(list);
      button.setAttribute("aria-expanded", "true");
    };
    if (delay) setTimeout(draw, delay);
    else draw();
  });
  button.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.querySelectorAll("[role=listbox]").forEach((l) => l.remove());
      button.setAttribute("aria-expanded", "false");
    }
  });
}

/** A Workday-style search prompt: Enter searches, a picked result becomes a pill next to the box. */
function searchPrompt(label: string, catalog: string[]): void {
  const field = document.createElement("div");
  field.setAttribute("data-automation-id", "formField-source");
  field.innerHTML = `<label for="src">${label}</label>
    <div data-automation-id="multiselectInputContainer"><div class="pills"></div>
      <input id="src" data-uxi-widget-type="selectinput" placeholder="Search"></div>`;
  document.body.append(field);
  const input = field.querySelector("input")!;
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    document.querySelectorAll("[data-automation-id=activeListContainer]").forEach((l) => l.remove());
    const list = document.createElement("div");
    list.setAttribute("data-automation-id", "activeListContainer");
    for (const text of catalog.filter((c) => c.toLowerCase().includes(input.value.toLowerCase()))) {
      const option = document.createElement("div");
      option.setAttribute("data-automation-id", "promptOption");
      option.setAttribute("data-automation-label", text);
      option.textContent = text;
      option.addEventListener("click", () => {
        field.querySelector(".pills")!.insertAdjacentHTML("beforeend", `<div data-automation-id="selectedItem">${text}</div>`);
      });
      list.append(option);
    }
    document.body.append(list);
  });
}

/** A react-select-style combobox: typing filters a menu, a click shows the choice beside the input. */
function comboBox(label: string, options: string[]): void {
  const field = document.createElement("div");
  field.innerHTML = `<label for="cb">${label}</label>
    <div class="select__control"><div class="select__value-container"><div class="select__placeholder">Select...</div>
      <input id="cb" role="combobox" aria-autocomplete="list" aria-controls="cb-menu"></div></div>`;
  document.body.append(field);
  const input = field.querySelector("input")!;
  const container = field.querySelector(".select__value-container")!;
  input.addEventListener("input", () => {
    document.getElementById("cb-menu")?.remove();
    if (!input.value) return;
    const menu = document.createElement("div");
    menu.id = "cb-menu";
    for (const text of options.filter((o) => o.toLowerCase().includes(input.value.toLowerCase()))) {
      const option = document.createElement("div");
      option.setAttribute("role", "option");
      option.textContent = text;
      option.addEventListener("click", () => {
        container.querySelector(".select__placeholder")?.remove();
        container.insertAdjacentHTML("afterbegin", `<div class="select__single-value">${text}</div>`);
        input.value = "";
        menu.remove();
      });
      menu.append(option);
    }
    field.append(menu);
  });
}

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
    searchPrompt("How Did You Hear About Us?", ["Indeed", "LinkedIn", "LinkedIn Ads", "Referral"]);
    const [field] = collectFields(document.body);
    expect(field).toMatchObject({ kind: "multi", label: "How Did You Hear About Us?" });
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
  });
});
