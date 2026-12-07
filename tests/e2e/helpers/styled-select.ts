import type { Locator } from "@playwright/test";

/** Read the original form value without interacting with the hidden select. */
export function styledSelectFormControl(trigger: Locator) {
  return trigger.locator("xpath=following-sibling::*[1][self::select]");
}

async function openStyledSelect(trigger: Locator) {
  await trigger.click();
  const listboxId = await trigger.getAttribute("aria-controls");
  if (!listboxId) throw new Error("Styled select did not expose its listbox ID");
  return trigger.page().getByRole("listbox").and(trigger.page().locator(`[id=${JSON.stringify(listboxId)}]`));
}

export async function chooseStyledSelectOption(trigger: Locator, name: string) {
  const listbox = await openStyledSelect(trigger);
  await listbox.getByRole("option", { name, exact: true }).click();
}

export async function chooseStyledSelectValue(trigger: Locator, value: string) {
  const listbox = await openStyledSelect(trigger);
  await listbox.getByRole("option").and(listbox.locator(`[data-value=${JSON.stringify(value)}]`)).click();
}
