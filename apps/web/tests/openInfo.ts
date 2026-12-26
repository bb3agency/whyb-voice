import { fireEvent, screen, within } from "@testing-library/react";

/** Opens every (i) in `root`: a line's reason is not drawn before it is asked for. */
export function openEveryInfo(root: HTMLElement): void {
  for (const info of within(root).queryAllByRole("button", { name: /^About / })) {
    if (info.getAttribute("aria-expanded") === "false") fireEvent.click(info);
  }
}

/** Opens what a row's last word opens: "Details", "Show it". */
export async function openRow(name: RegExp): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name }));
}
