import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { recordTabTitle } from "@/app/c/[slug]/ClientPageTop";
import { leadNouns } from "@/lib/businessCapabilities";
import { useTabTitle } from "@/lib/tabTitle";

/** The browser tab says which screen it holds, so two tabs and the history can be told apart. */
describe("the browser tab's name", () => {
  afterEach(() => {
    document.title = "";
  });

  it("follows the screen, and is the product's again once the console is left", () => {
    const { rerender, unmount } = renderHook(({ name }) => useTabTitle(name), { initialProps: { name: "Leads" as string | null } });
    expect(document.title).toBe("Leads · WHYB Voice");
    rerender({ name: "Call logs" });
    expect(document.title).toBe("Call logs · WHYB Voice");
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
    const nouns = leadNouns(false);
    expect(recordTabTitle(["calls", "0190"], nouns)).toBe("One call");
    expect(recordTabTitle(["leads", "0190"], nouns)).toBe("One lead");
    expect(recordTabTitle(["calls"], nouns)).toBeNull();
    expect(recordTabTitle(["agents", "new"], nouns)).toBeNull();
  });
});
