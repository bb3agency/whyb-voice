/** One shape from the first grey to the page: a list, two columns or one panel (`ClientPageTop`). */
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PageLoading } from "@/app/c/[slug]/ClientPageTop";
import { PageTopFrame } from "@/components/console/pageTop";

const nav = vi.hoisted(() => ({ pathname: "/c/acme" }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  usePathname: () => nav.pathname,
}));

const shape = () => document.querySelector("[data-loading-shape]")?.getAttribute("data-loading-shape");

describe("the shape of a page on its way", () => {
  beforeEach(() => {
    nav.pathname = "/c/acme";
  });

  it.each([
    ["/c/acme", "columns"],
    ["/c/acme/calls", "list"],
    ["/c/acme/settings/team", "columns"],
    ["/c/acme/settings/models", "page"],
    ["/c/acme/billing/", "columns"],
    ["/c/acme/agents/new", "page"],
  ])("%s is %s", (pathname, expected) => {
    nav.pathname = pathname;
    render(<PageLoading />);
    expect(screen.getByRole("status").textContent).toBe("Opening…");
    expect(shape()).toBe(expected);
  });

  it("shows a record's way back before the session is known", () => {
    nav.pathname = "/c/acme/calls/0192f0aa-0000-7000-8000-0000000000a1";
    render(
      <PageTopFrame on title="Call logs">
        <PageLoading />
      </PageTopFrame>,
    );
    expect(screen.getByRole("link", { name: "All calls" }).getAttribute("href")).toBe("/c/acme/calls");
    expect(screen.queryByText("Call logs")).toBeNull();
    expect(shape()).toBe("columns");
  });
});
