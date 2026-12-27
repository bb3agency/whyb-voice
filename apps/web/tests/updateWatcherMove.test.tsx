import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { UpdateWatcher } from "@/components/UpdateWatcher";

/** A page opened after a deploy is loaded whole, unless words stand in what stays on the screen. */

const at = vi.hoisted(() => ({ path: "/c/acme/leads" }));
vi.mock("next/navigation", () => ({ usePathname: () => at.path }));
vi.mock("@/lib/buildInfo", async (original) => {
  const real = await original<typeof import("@/lib/buildInfo")>();
  return {
    ...real,
    BUILD: { version: "1.0.0", commit: "aaaaaaa", builtAt: "" },
    isNewerBuild: (server: { commit?: string } | null) => server?.commit === "bbbbbbb",
  };
});

let commit: string;
let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
  at.path = "/c/acme/leads";
  commit = "aaaaaaa";
  reload = vi.fn();
  vi.stubGlobal("location", { ...window.location, reload });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ version: "1.0.0", commit, builtAt: "" }))));
  window.sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

const page = () => (
  <>
    <UpdateWatcher />
    <textarea aria-label="Ask Pip" />
  </>
);

async function moveAfterDeploy(words: string) {
  const { rerender } = render(page());
  await act(async () => {});
  const box = screen.getByLabelText<HTMLTextAreaElement>("Ask Pip");
  fireEvent.focusIn(box);
  if (words) fireEvent.change(box, { target: { value: words } });
  commit = "bbbbbbb";
  at.path = "/c/acme/calls";
  rerender(page());
  await act(async () => {});
}

it("loads the opened page on the new version", async () => {
  await moveAfterDeploy("");
  expect(reload).toHaveBeenCalledOnce();
});

it("leaves the choice to a person with half a question to Pip", async () => {
  await moveAfterDeploy("Which leads asked for");
  expect(reload).not.toHaveBeenCalled();
  expect(screen.getByText("A new version is ready. Save your work first.")).toBeTruthy();
});
