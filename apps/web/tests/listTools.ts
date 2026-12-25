import { fireEvent, screen, waitFor } from "@testing-library/react";

/** The filters of Calls and Leads wait behind one button over the list. Opens them if they are closed. */
export async function openFilters(): Promise<HTMLElement> {
  const button = await screen.findByRole("button", { name: /^Filters/ });
  if (button.getAttribute("aria-expanded") === "false") fireEvent.click(button);
  await waitFor(() => {
    if (button.getAttribute("aria-expanded") !== "true") throw new Error("the filters did not open");
  });
  return button;
}

/** A button among those filters, by its own words. */
export async function filterButton(name: string | RegExp): Promise<HTMLElement> {
  await openFilters();
  return screen.findByRole("button", { name });
}

/** One entry of the ⋯ beside the page's name, with the menu open. */
export async function pageMenuItem(name: string | RegExp): Promise<HTMLElement> {
  if (!screen.queryByRole("menu")) fireEvent.click(await screen.findByRole("button", { name: /^More for your/ }));
  return screen.findByRole("menuitem", { name });
}

export const isOff = (item: HTMLElement) => item.getAttribute("aria-disabled") === "true";

/** What a quick filter hides under More, or shows in the row. */
export async function quickFilter(name: RegExp, more: RegExp): Promise<void> {
  const shown = screen.queryByRole("radio", { name });
  if (shown) {
    fireEvent.click(shown);
    return;
  }
  fireEvent.click(await screen.findByRole("button", { name: more }));
  fireEvent.click(await screen.findByRole("menuitem", { name }));
}

/** The lines' tick boxes, which are asked for. */
export async function choosePeople(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: "Choose people" }));
}

/** Turns the lines into the table, with every column the server offers. */
export async function showTheTable(): Promise<void> {
  fireEvent.click(await pageMenuItem("Choose columns"));
  fireEvent.click(await screen.findByRole("button", { name: "Show every column" }));
  fireEvent.click(await screen.findByRole("button", { name: "Done" }));
}

/** One of those tick boxes, asking for them first where they are not shown. */
export async function tickBox(label: string): Promise<HTMLElement> {
  const choose = await screen.findByRole("button", { name: /^(Choose people|Done)$/ });
  if (choose.textContent === "Choose people") fireEvent.click(choose);
  return screen.findByLabelText(label);
}

/** Every row of a page of rows, opened with its one button, so what is inside can be read and pressed. */
export async function openRows(): Promise<void> {
  const button = await screen.findByRole("button", { name: /^(Open|Close) all$/ });
  if (button.textContent === "Open all") fireEvent.click(button);
}
