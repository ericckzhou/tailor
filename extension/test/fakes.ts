import { vi } from "vitest";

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

// -- a fake ``chrome`` for the background worker ---------------------------------------------------

type Listener = (...args: any[]) => unknown; // eslint-disable-line @typescript-eslint/no-explicit-any

/** What a fake page's content script answers; ``present`` is whether it has been injected yet. */
export interface FakePage {
  present: boolean;
  autoFill: ReturnType<typeof vi.fn>;
  offerConfirm: ReturnType<typeof vi.fn>;
  hasReceipt: ReturnType<typeof vi.fn>;
  fill: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  place: () => string;
}

export interface FakeChrome {
  session: Record<string, unknown>;
  local: Record<string, unknown>;
  page: FakePage;
  removed: ReturnType<typeof vi.fn>;
  /** The paths (with query) the worker asked Tailor for, in order. */
  fetched: () => string[];
  /** The JSON bodies the worker sent, by path. */
  sent: Record<string, unknown>;
  /** Tab ``tabId`` finished loading ``url``. */
  load: (tabId: number, url: string) => void;
  navigate: (tabId: number, url: string, documentId?: string) => void;
  /** A message from a content script in ``tabId``; resolves to the reply (undefined when ignored). */
  fromPage: (tabId: number, message: unknown, extensionId?: string, frameId?: number) => Promise<unknown>;
  /** A message from the popup. */
  fromPopup: (message: unknown) => Promise<unknown>;
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Let the worker's chained promises run. */
export const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

/** Install a fake ``chrome`` and ``fetch``; ``answer`` gives Tailor's response to each path. */
export function fakeChrome(answer: (path: string, init?: RequestInit) => Response): FakeChrome {
  const listeners: Record<"message" | "updated" | "removed", Listener[]> = { message: [], updated: [], removed: [] };
  const urls = new Map<number, string>();
  const documents = new Map<number, string>();
  const documentOf = (id: number) => documents.get(id) ?? `doc-${id}`;
  const session: Record<string, unknown> = {};
  const local: Record<string, unknown> = { token: "tlr_test", base: "http://127.0.0.1:8417" };
  const paths: string[] = [];
  const sent: Record<string, unknown> = {};
  const page: FakePage = {
    present: false,
    autoFill: vi.fn(),
    offerConfirm: vi.fn(() => false),
    hasReceipt: vi.fn(() => false),
    fill: vi.fn(async () => ({ filled: [], attached: [], kept: 0, left: [] })),
    stop: vi.fn(),
    place: () => "",
  };
  Object.defineProperty(globalThis, "__tailor", { get: () => (page.present ? page : undefined), configurable: true });

  const area = (store: Record<string, unknown>) => ({
    get: async (keys?: string | string[] | null) => {
      const wanted = keys == null ? Object.keys(store) : Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(wanted.filter((k) => k in store).map((k) => [k, store[k]]));
    },
    set: async (items: Record<string, unknown>) => void Object.assign(store, structuredClone(items)),
    remove: async (keys: string | string[]) => [keys].flat().forEach((k) => delete store[k]),
  });
  const removed = vi.fn(async (tabId: number) => listeners.removed.forEach((l) => l(tabId)));

  (globalThis as { chrome?: unknown }).chrome = {
    runtime: {
      id: "tailor-ext",
      getManifest: () => ({
        host_permissions: [
          "http://127.0.0.1/*", "http://localhost/*", "https://*.greenhouse.io/*", "https://*.lever.co/*",
          "https://*.ashbyhq.com/*", "https://*.myworkdayjobs.com/*", "https://*.icims.com/*",
        ],
      }),
      onMessage: { addListener: (l: Listener) => listeners.message.push(l) },
    },
    tabs: {
      get: async (id: number) => ({ id, url: urls.get(id) }),
      remove: removed,
      query: async () => [],
      onRemoved: { addListener: (l: Listener) => listeners.removed.push(l) },
      onUpdated: { addListener: (l: Listener) => listeners.updated.push(l) },
    },
    storage: { session: area(session), local: area(local) },
    scripting: {
      executeScript: async ({ target, files, func, args = [] }: {
        target: {tabId: number; documentIds?: string[]}; files?: string[]; func?: Listener; args?: unknown[];
      }) => {
        const documentId = documentOf(target.tabId);
        if (target.documentIds && !target.documentIds.includes(documentId)) throw new Error("No such document");
        if (files) {
          page.present = true;
          return [];
        }
        return [{ frameId: 0, documentId, result: await func!(...args) }];
      },
    },
  };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = url.replace(/^http:\/\/127\.0\.0\.1:8417/, "");
    paths.push(path);
    if (typeof init?.body === "string") sent[path] = JSON.parse(init.body);
    return answer(path, init);
  });

  const message = (msg: unknown, sender: object) =>
    new Promise((resolve) => {
      const results = listeners.message.map((l) => l(msg, sender, resolve));
      if (!results.includes(true)) resolve(undefined);
    });
  return {
    session,
    local,
    page,
    removed,
    sent,
    fetched: () => [...paths],
    load: (tabId, url) => {
      urls.set(tabId, url);
      listeners.updated.forEach((l) => l(tabId, { status: "complete" }, { id: tabId, url }));
    },
    navigate: (tabId, url, documentId) => {
      urls.set(tabId, url);
      if (documentId) documents.set(tabId, documentId);
    },
    fromPage: (tabId, msg, extensionId = "tailor-ext", frameId = 0) =>
      message(msg, { id: extensionId, frameId, documentId: documentOf(tabId), tab: { id: tabId } }),
    fromPopup: (msg) => message(msg, { id: "tailor-ext" }),
  };
}

/** A fresh copy of the background worker, registering its listeners on the current fake ``chrome``. */
export async function loadBackground(): Promise<typeof import("../src/background")> {
  vi.resetModules();
  return import("../src/background");
}
