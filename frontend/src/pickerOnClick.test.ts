import { afterEach, describe, expect, it, vi } from "vitest";
import { installPickerOnClick } from "./pickerOnClick";

function input(type: string, attrs: Partial<HTMLInputElement> = {}): HTMLInputElement {
  const el = document.createElement("input");
  el.type = type;
  Object.assign(el, attrs);
  el.showPicker = vi.fn();
  document.body.appendChild(el);
  return el;
}

describe("installPickerOnClick", () => {
  let uninstall: () => void = () => {};
  afterEach(() => {
    uninstall();
    document.body.innerHTML = "";
  });

  it("opens the picker when a date or time field is clicked", () => {
    uninstall = installPickerOnClick();
    const date = input("date");
    const time = input("time");
    date.click();
    time.click();
    expect(date.showPicker).toHaveBeenCalledTimes(1);
    expect(time.showPicker).toHaveBeenCalledTimes(1);
  });

  it("leaves other inputs and disabled fields alone", () => {
    uninstall = installPickerOnClick();
    const text = input("text");
    const disabled = input("date", { disabled: true });
    text.click();
    disabled.click();
    expect(text.showPicker).not.toHaveBeenCalled();
    expect(disabled.showPicker).not.toHaveBeenCalled();
  });

  it("ignores a browser that refuses to open the picker", () => {
    uninstall = installPickerOnClick();
    const date = input("date");
    date.showPicker = vi.fn(() => {
      throw new DOMException("already open", "InvalidStateError");
    });
    expect(() => date.click()).not.toThrow();
  });
});
