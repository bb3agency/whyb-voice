import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { recordTabTitle } from "@/app/c/[slug]/ClientPageTop";
import { ownWordsOf } from "@/lib/ownWords";
import { useTabTitle } from "@/lib/tabTitle";

/** The browser tab says which screen it holds, so two tabs and the history can be told apart. */
describe("the browser tab's name", () => {
  afterEach(() => {
    document.title = "";
  });

  it("follows the screen, and is the product's again once the console is left", () => {
    const { rerender, unmount } = renderHook(({ name }) => useTabTitle(name), { initialProps: { name: "Leads" as string | null } });
    expect(document.title).toBe("Leads · WHYB Voice");
    rerender({ name: "Calls" });
    expect(document.title).toBe("Calls · WHYB Voice");
    unmount();
    expect(document.title).toBe("WHYB Voice");
  });

  it("stands when the router writes the site's title again after a page has opened", async () => {
    renderHook(() => useTabTitle("Agents"));
    document.title = "WHYB Voice";
    await waitFor(() => expect(document.title).toBe("Agents · WHYB Voice"));
  });

  it("leaves the name alone where another part of the page gives it", () => {
    document.title = "Sri Clinic: Billing · WHYB Voice";
    renderHook(() => useTabTitle(null));
    expect(document.title).toBe("Sri Clinic: Billing · WHYB Voice");
  });

  it("tells one record from its list, and never by a person's name", () => {
    const own = ownWordsOf({ person: "patient", people: "patients" });
    expect(recordTabTitle(["calls", "0190"], own)).toBe("One call");
    expect(recordTabTitle(["leads", "0190"], own)).toBe("One patient");
    expect(recordTabTitle(["calls"], own)).toBeNull();
    expect(recordTabTitle(["agents", "new"], own)).toBeNull();
  });
});
