import { screen, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/** Open a Dropdown and pick the option whose value or label matches, like `selectOptions` for a native select. */
export async function pickOption(user: Pick<UserEvent, "click">, combobox: HTMLElement, valueOrLabel: string) {
  await user.click(combobox);
  const options = within(screen.getByRole("listbox")).getAllByRole("option");
  const option = options.find((o) => o.dataset.value === valueOrLabel) ?? options.find((o) => o.textContent === valueOrLabel);
  if (!option) throw new Error(`No option "${valueOrLabel}" in ${options.map((o) => o.textContent).join(", ")}`);
  await user.click(option);
}
