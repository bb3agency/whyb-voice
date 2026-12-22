/**
 * Opening another operator screen shows something at once. Every route is dynamic, so
 * without a loading boundary a sidebar click shows nothing until the server answers
 * (measured on a production build at 400 ms latency: about one second of no change).
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoA11yViolations } from "./a11y";

import AdminScreenLoading from "@/app/admin/loading";
import AdminNotFound from "@/app/admin/not-found";

describe("the operator console's loading boundary", () => {
  it("exists at the realm root, so every admin screen inherits it", () => {
    expect(existsSync(resolve(__dirname, "../src/app/admin/loading.tsx"))).toBe(true);
  });

  it("says a screen is opening rather than drawing nothing", () => {
    render(<AdminScreenLoading />);
    expect(screen.getByRole("status").textContent).toContain("Opening this screen");
  });

  it("keeps the console around an address that names no screen", async () => {
    expect(existsSync(resolve(__dirname, "../src/app/admin/[...missing]/page.tsx"))).toBe(true);
    const { container } = render(<AdminNotFound />);
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to Clients" }).getAttribute("href")).toBe("/admin");
    await expectNoA11yViolations(container, "admin/not-found.tsx");
  });
});
