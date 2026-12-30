import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

import { DisputeNotice, SuspendedNotice } from "@/app/c/[slug]/SuspendedNotice";

import { expectNoA11yViolations } from "./a11y";
import { OWNER_ME, prepaidWallet } from "./fixtures/sharedReads";
import { renderClientPage } from "./harness";

const me = (status: string) => ({
  "/v1/me": { ...OWNER_ME, role: "staff", organization: { ...OWNER_ME.organization, status } },
});

it("tells everybody on a suspended account why no call goes out", async () => {
  const { container } = await renderClientPage(<SuspendedNotice />, me("suspended"));
  const line = await screen.findByRole("button", { name: /^Outgoing calls are stopped/ });
  fireEvent.click(line);
  expect(container.textContent).toContain("We suspended this account and emailed the owner why.");
  expect(container.textContent).toContain("Your agents still answer the people who ring you.");
  await expectNoA11yViolations(container, "the suspension notice");
});

it("says nothing on any other account", async () => {
  for (const status of ["onboarding", "active"]) {
    const { container, calls, unmount } = await renderClientPage(<SuspendedNotice />, me(status));
    await waitFor(() => expect(calls.some((call) => call.path === "/v1/me")).toBe(true));
    expect(container.textContent).toBe("");
    unmount();
  }
});

it("tells everybody why no call goes out while a payment is disputed, whatever the credit", async () => {
  const { container } = await renderClientPage(<DisputeNotice />, {
    ...me("active"),
    "/v1/billing/wallet": prepaidWallet({ payment_disputed: true }),
  });
  fireEvent.click(await screen.findByRole("button", { name: /^Outgoing calls are stopped/ }));
  expect(container.textContent).toContain("Your bank is deciding a disputed payment.");
  await expectNoA11yViolations(container, "the dispute notice");
});

it("says it once on a suspended account, and nothing with no dispute", async () => {
  for (const [status, disputed] of [["suspended", true], ["active", false]] as const) {
    const { container, calls, unmount } = await renderClientPage(<DisputeNotice />, {
      ...me(status),
      "/v1/billing/wallet": prepaidWallet({ payment_disputed: disputed }),
    });
    await waitFor(() => expect(calls.length).toBeGreaterThan(1));
    await waitFor(() => expect(container.textContent).toBe(""));
    unmount();
  }
});
