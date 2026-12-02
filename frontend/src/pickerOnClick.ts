// Native date/time inputs only open their picker from the small icon on the
// right. This makes a click anywhere on the field open it.
const PICKER_TYPES = new Set(["date", "time", "datetime-local", "month", "week"]);

export function openPickerOnClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (!PICKER_TYPES.has(target.type) || target.disabled || target.readOnly) return;
  try {
    target.showPicker?.();
  } catch {
    // showPicker throws if the picker is already open or the browser refuses;
    // the field still works by typing or via its own icon.
  }
}

export function installPickerOnClick(doc: Document = document): () => void {
  doc.addEventListener("click", openPickerOnClick);
  return () => doc.removeEventListener("click", openPickerOnClick);
}
