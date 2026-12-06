/** Fake script-drawn dropdowns that behave like Workday's, for jsdom tests. */
/** A Workday-style list button: options only exist once it is clicked, in a list at the end of the page. */
export function listButton(
  id: string,
  label: string,
  options: string[],
  { delay = 0, onPick = (_: string) => {}, into = document.body as HTMLElement } = {},
): void {
  const field = document.createElement("div");
  field.setAttribute("data-automation-id", `formField-${id}`);
  field.innerHTML = `<label for="${id}">${label}<abbr>*</abbr></label>
    <button type="button" id="${id}" aria-haspopup="listbox" aria-expanded="false"
      aria-label="${label} Select One Required">Select One</button>`;
  into.append(field);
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

/**
 * A Workday-style search prompt: Enter searches, a picked result becomes a pill next to the box.
 * ``opening`` is the default list a click shows; ``delay`` is how long the search's results take.
 */
export function searchPrompt(
  into: HTMLElement,
  id: string,
  label: string,
  catalog: string[],
  { opening = [], delay = 0 }: { opening?: string[]; delay?: number } = {},
): void {
  const field = document.createElement("div");
  field.setAttribute("data-automation-id", `formField-${id}`);
  field.innerHTML = `<label for="${id}">${label}</label>
    <div data-automation-id="multiselectInputContainer"><div class="pills"></div>
      <input id="${id}" data-uxi-widget-type="selectinput" placeholder="Search"></div>`;
  into.append(field);
  const input = field.querySelector("input")!;
  if (opening.length) input.addEventListener("click", () => showList(opening));
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const query = input.value.toLowerCase();
    const results = catalog.filter((c) => c.toLowerCase().includes(query));
    if (delay) setTimeout(() => showList(results), delay);
    else showList(results);
  });
  function showList(texts: string[]): void {
    document.querySelectorAll("[data-automation-id=activeListContainer]").forEach((l) => l.remove());
    const list = document.createElement("div");
    list.setAttribute("data-automation-id", "activeListContainer");
    for (const text of texts) {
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
  }
}

/**
 * A react-select-style combobox: pressing it opens the whole menu, typing filters it, a click shows the
 * choice beside the input, and Escape or leaving the box closes it. ``search`` makes it a search box
 * that shows nothing until typed into and answers late, like a place lookup.
 */
export function comboBox(
  label: string,
  options: string[],
  { id = "cb", search, into = document.body as HTMLElement }: { id?: string; search?: (typed: string) => string[]; into?: HTMLElement } = {},
): void {
  const field = document.createElement("div");
  field.innerHTML = `<label for="${id}">${label}</label>
    <div class="select__control"><div class="select__value-container"><div class="select__placeholder">Select...</div>
      <input id="${id}" role="combobox" aria-autocomplete="list" aria-expanded="false"></div></div>`;
  into.append(field);
  const input = field.querySelector("input")!;
  const container = field.querySelector(".select__value-container")!;
  const menuId = `${id}-menu`;
  const closeMenu = () => {
    document.getElementById(menuId)?.remove();
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-controls");
  };
  const draw = (shown: string[]) => {
    closeMenu();
    const menu = document.createElement("div");
    menu.id = menuId;
    for (const text of shown) {
      const option = document.createElement("div");
      option.setAttribute("role", "option");
      option.textContent = text;
      option.addEventListener("click", () => {
        container.querySelector(".select__placeholder")?.remove();
        container.querySelector(".select__single-value")?.remove();
        container.insertAdjacentHTML("afterbegin", `<div class="select__single-value">${text}</div>`);
        input.value = "";
        closeMenu();
      });
      menu.append(option);
    }
    field.append(menu);
    input.setAttribute("aria-expanded", "true");
    input.setAttribute("aria-controls", menuId);
  };
  const show = () => {
    if (search) {
      const typed = input.value;
      if (typed) setTimeout(() => input.value === typed && draw(search(typed)), 20);
      else draw([]);
    } else {
      draw(options.filter((o) => o.toLowerCase().includes(input.value.toLowerCase())));
    }
  };
  input.addEventListener("mousedown", show);
  input.addEventListener("input", show);
  input.addEventListener("keydown", (e) => e.key === "Escape" && closeMenu());
  input.addEventListener("blur", closeMenu);
}
