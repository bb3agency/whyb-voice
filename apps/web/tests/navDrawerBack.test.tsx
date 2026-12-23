import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

let pathname = "/c/acme/leads";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

import { NavDrawer } from "@/components/navDrawer";

it("closes the open menu when Back puts another page under it, and leaves a closed one alone", () => {
  const onClose = vi.fn();
  const menu = (isOpen: boolean) => (
    <NavDrawer isOpen={isOpen} onClose={onClose} label="Navigation">
      <button type="button">Calls</button>
    </NavDrawer>
  );
  const { rerender } = render(menu(true));
  rerender(menu(true));
  expect(onClose).not.toHaveBeenCalled();
  pathname = "/c/acme";
  rerender(menu(true));
  expect(onClose).toHaveBeenCalledTimes(1);
  pathname = "/c/acme/calls";
  rerender(menu(false));
  expect(onClose).toHaveBeenCalledTimes(1);
});
