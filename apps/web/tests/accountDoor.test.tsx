import { QueryClient } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AccountDoor } from "@/app/c/[slug]/AccountDoor";

import { problem, renderClientPage, type ApiCall } from "./harness";
import { OWNER_ME } from "./fixtures/sharedReads";

const shown = async (me: unknown) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await renderClientPage(
    <AccountDoor>
      <p>the whole console</p>
    </AccountDoor>,
    { "/v1/me": me },
    "acme",
    client,
  );
};

describe("somebody this account is not open to", () => {
  it("shows one page with the way out, not a console whose every part failed", async () => {
    await shown(problem(403, { type: "https://whybvoice.com/problems/forbidden" }));
    expect(await screen.findByRole("heading", { name: "You are not on this account's team" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sign out/ })).toBeTruthy();
    expect(screen.queryByText("the whole console")).toBeNull();
  });

  it("says a closed account is closed, in the server's words", async () => {
    await shown(
      problem(403, { type: "https://whybvoice.com/problems/account_closed", detail: "This account has been closed." }),
    );
    expect(await screen.findByRole("heading", { name: "This account is closed" })).toBeTruthy();
    expect(screen.getByText("This account has been closed.")).toBeTruthy();
    expect(screen.queryByText("the whole console")).toBeNull();
  });

  /** `/v1/me` answers for the closed account when it is named, and for the login's others when not. */
  const closedHere = (unscoped: unknown) => (call: ApiCall) =>
    Object.entries(call.headers).some(([name, value]) => name.toLowerCase() === "x-org-slug" && value)
      ? problem(403, { type: "https://whybvoice.com/problems/account_closed", detail: "This account has been closed." })
      : unscoped;

  it("leads from a closed account to the person's other business", async () => {
    await shown(closedHere(OWNER_ME));
    expect((await screen.findByRole("link", { name: "Open another business" })).getAttribute("href")).toContain("/c");
    expect(screen.getByRole("button", { name: /Sign out/ })).toBeTruthy();
  });

  it("tells the owner of an erased account that it is closed, at the address they saved", async () => {
    await shown((call: ApiCall) =>
      Object.entries(call.headers).some(([name, value]) => name.toLowerCase() === "x-org-slug" && value)
        ? problem(403, { type: "https://whybvoice.com/problems/forbidden" })
        : problem(403, {
            type: "https://whybvoice.com/problems/account_closed",
            detail: "This account was closed. Its calls and people's details have been deleted.",
          }),
    );
    expect(await screen.findByRole("heading", { name: "This account is closed" })).toBeTruthy();
    expect(screen.getByText(/have been deleted/)).toBeTruthy();
    expect(screen.queryByText(/taken|removed you/)).toBeNull();
  });

  it("offers a new business to somebody whose only account is closed", async () => {
    await shown(problem(403, { type: "https://whybvoice.com/problems/account_closed" }));
    const link = await screen.findByRole("link", { name: "Set up a new business" });
    expect(link.getAttribute("href")).toContain("/signup/business");
  });

  it("leaves the console alone when they belong, and when who is here could not be read", async () => {
    await shown(OWNER_ME);
    expect(await screen.findByText("the whole console")).toBeTruthy();
  });

  it("keeps the console through a read that failed", async () => {
    await shown(problem(503));
    expect(await screen.findByText("the whole console")).toBeTruthy();
    expect(screen.queryByRole("heading")).toBeNull();
  });
});
