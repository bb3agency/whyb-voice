import { screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { Row } from "@/app/c/[slug]/attention/rows";

import { OWNER_ME } from "./fixtures/sharedReads";
import { renderClientPage } from "./harness";

it("business papers we did not accept lead to the page they are sent from", async () => {
  await renderClientPage(
    <Row
      item={{
        kind: "papers_refused",
        id: "papers",
        title: "Your business papers were not accepted",
        detail: "See what we said, then send them again.",
        rule: null,
        occurred_at: "2026-12-26T05:00:00Z",
        href: "/verify-business",
      }}
      to="/c/acme/verify-business"
    />,
    { "/v1/me": OWNER_ME },
  );
  expect(screen.getByText("Papers not accepted")).toBeTruthy();
  expect(screen.getByText("Send them again")).toBeTruthy();
  expect(screen.getByRole("link").getAttribute("href")).toBe("/c/acme/verify-business");
});
