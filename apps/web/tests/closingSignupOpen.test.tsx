import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { Closing } from "@/components/marketing/home/closing";

it("offers the open door under its one name, not as a question about how to get one", () => {
  render(<Closing />);
  const links = screen.getAllByRole("link", { name: /Get started/ });
  expect(links.every((a) => a.getAttribute("href") === "/signup")).toBe(true);
  expect(screen.queryByRole("link", { name: /How to get one/i })).toBeNull();
});
