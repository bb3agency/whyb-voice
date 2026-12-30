import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AnchorHistory } from "@/components/anchorHistory";

/** What Back needs from a link to a part of the page: an entry the router can open again. */
describe("a history entry made by a plain link to a part of the page", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("is written through the router, once, and one the router made is left alone", () => {
    render(<AnchorHistory />);
    window.history.replaceState(null, "", "/c/acme/verify-business#step-pledge");
    const written = vi.spyOn(window.history, "replaceState");
    window.dispatchEvent(new Event("hashchange"));
    expect(written.mock.calls).toEqual([[null, "", expect.stringMatching(/\/c\/acme\/verify-business#step-pledge$/)]]);

    window.history.replaceState({ __NA: true }, "", "/c/acme/verify-business");
    written.mockClear();
    window.dispatchEvent(new Event("hashchange"));
    expect(written).not.toHaveBeenCalled();
  });
});
