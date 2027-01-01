import { fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

/**
 * Every folded row of a page (`FoldGroup rows`) stands open, as its reader left it: for a file whose
 * tests are about what is IN the rows. Where they start folded is a test of its own
 * (`knowledgeRows.test.tsx`).
 */
export function everyRowOpen(): void {
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    const read = Storage.prototype.getItem;
    spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key: string) {
      return key.startsWith("whyb:fold:") ? "open" : read.call(this, key);
    });
  });
  afterEach(() => spy.mockRestore());
}

/** The teaching card on Knowledge stands open, as the link in the top bar's New leaves it. */
export function teachingOpen(): void {
  beforeEach(() => window.history.replaceState(null, "", "/?teach=1"));
}

/** The scripts row counts the account's lines and campaigns. */
export const SCRIPT_COUNTS = { "/v1/inbound-lines": { lines: [] }, "/v1/campaigns": [] };

/** One card of Business details, opened by its own button ("Change", or "Add one" where it is empty). */
export async function openAnswer(id: string): Promise<HTMLElement> {
  const card = await waitFor(() => {
    const found = document.getElementById(`answers-${id}`);
    if (!found) throw new Error(`No card answers-${id}`);
    return found;
  });
  fireEvent.click(card.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!);
  return card;
}
