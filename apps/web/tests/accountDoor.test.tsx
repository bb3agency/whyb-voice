import { QueryClient } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AccountDoor } from "@/app/c/[slug]/AccountDoor";

import { problem, renderClientPage } from "./harness";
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
