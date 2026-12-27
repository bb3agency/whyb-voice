import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { ClientFind } from "@/app/c/[slug]/ClientFind";
import { ToastProvider } from "@/components/arc/toast";

const { arrives, land } = vi.hoisted(() => {
  let land = () => {};
  return { arrives: new Promise<void>((done) => (land = done)), land: () => land() };
});
vi.mock("@/app/c/[slug]/FindBody", async () => {
  await arrives;
  return { FindBody: () => <div role="dialog" aria-label="Find" /> };
});

it("shows that the press was taken while the box is still on its way, and rests once it is there", async () => {
  render(
    <ToastProvider>
      <ClientFind slug="acme" />
    </ToastProvider>,
  );
  const button = screen.getByRole("button", { name: "Find a person, call or screen" });
  expect(button.getAttribute("aria-busy")).toBeNull();
  fireEvent.click(button);
  expect(button.getAttribute("aria-busy")).toBe("true");
  await act(async () => land());
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Find" })).toBeTruthy());
  expect(button.getAttribute("aria-busy")).toBeNull();
});
