/** Acting on a page the way a person would, so React and similar frameworks see the change. */

/** How long to wait for a page to react. Tests shorten these. */
export const WAIT = { open: 1500, settle: 400, poll: 40 };

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Poll ``find`` until it returns something, or give up after ``ms``. */
export async function waitFor<T>(find: () => T | null | undefined, ms = WAIT.open): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const found = find();
    if (found) return found;
    if (Date.now() >= end) return null;
    await sleep(WAIT.poll);
  }
}

export function emit(el: Element, ...types: string[]): void {
  for (const type of types) el.dispatchEvent(new Event(type, { bubbles: true }));
}

/** Leave a box the way tabbing out would: Workday saves some boxes only then, and React hears focusout, not blur. */
export function leave(el: Element): void {
  el.dispatchEvent(new FocusEvent("blur"));
  el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
}

/** Set a value the way typing would, so React and similar frameworks notice it. */
export function setValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  const view = el.ownerDocument.defaultView;
  const proto =
    el.tagName === "TEXTAREA"
      ? view?.HTMLTextAreaElement.prototype
      : el.tagName === "SELECT"
        ? view?.HTMLSelectElement.prototype
        : view?.HTMLInputElement.prototype;
  const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : undefined;
  if (setter) setter.call(el, value);
  else el.value = value;
  emit(el, "input", "change");
}

function mouse(el: Element, type: string): void {
  const view = el.ownerDocument.defaultView;
  const Ctor = (type.startsWith("pointer") ? view?.PointerEvent : undefined) ?? view?.MouseEvent ?? MouseEvent;
  el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, button: 0 }));
}

/** A full mouse press: some widgets open on mousedown, others on click. */
export function press(el: HTMLElement): void {
  el.scrollIntoView?.({ block: "nearest" });
  mouse(el, "pointerdown");
  mouse(el, "mousedown");
  el.focus?.();
  mouse(el, "pointerup");
  mouse(el, "mouseup");
  mouse(el, "click");
}

const KEY_CODES: Record<string, number> = { Enter: 13, Escape: 27, ArrowDown: 40 };

/** Press and release one key on ``el``. */
export function key(el: Element, name: string): void {
  const view = el.ownerDocument.defaultView;
  const code = KEY_CODES[name] ?? name.toUpperCase().charCodeAt(0);
  for (const type of ["keydown", "keyup"]) {
    const event = new (view?.KeyboardEvent ?? KeyboardEvent)(type, { key: name, bubbles: true, cancelable: true });
    // Older widgets read keyCode, which the constructor can't set.
    Object.defineProperty(event, "keyCode", { get: () => code });
    Object.defineProperty(event, "which", { get: () => code });
    el.dispatchEvent(event);
  }
}

export function isShown(el: Element): boolean {
  if (el.closest("[hidden], [aria-hidden='true']")) return false;
  const view = el.ownerDocument.defaultView;
  for (let node: Element | null = el; node; node = node.parentElement) {
    const style = view?.getComputedStyle(node);
    if (style && (style.display === "none" || style.visibility === "hidden")) return false;
  }
  return true;
}

/** Outline what Tailor filled, so the user can check it before submitting. */
export function mark(el: HTMLElement): void {
  el.style.outline = "2px solid #5b7cfa";
  el.setAttribute("data-tailor-filled", "");
}
