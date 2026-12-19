import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Row } from "@/app/c/[slug]/attention/rows";
import type { AttentionItem } from "@/lib/api/attention";

import { OWNER_ME } from "./fixtures/sharedReads";
import { renderClientPage } from "./harness";

/** "SAVE OUR NUMBER" NOW GOES FROM THE OWNER'S WHATSAPP (D-1159): stopped, or on their card. */

const item = (over: Partial<AttentionItem>): AttentionItem => ({
  kind: "save_number_stopped",
  id: "save-number",
  title: "“Save our number” is not going out",
  detail: "Connect your WhatsApp to send it again.",
  rule: "not_connected",
  occurred_at: "2026-12-20T05:00:00Z",
  href: "/integrations#whatsapp",
  ...over,
});
const READ = "/v1/whatsapp/caller-messages/save_number/charge-read";
const CHARGED = item({
  kind: "save_number_charged",
  title: "Meta charges you for “Save our number”",
  rule: "ready",
  href: "/integrations#caller-messages",
});

describe("the save our number notice", () => {
  it("offers to connect, or to set it up where another company's key is saved", async () => {
    await renderClientPage(
      <ul>
        <Row item={item({})} to="/c/acme/integrations#whatsapp" />
        <Row item={item({ rule: "provider_setup" })} to="/c/acme/integrations#caller-messages" />
      </ul>,
      { "/v1/me": OWNER_ME },
    );
    expect(screen.getByText("Connect WhatsApp")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Got it" })).toBeNull();
    expect(screen.getByText("Set it up")).toBeTruthy();
  });

  it("leads to the switch and is put away by the owner", async () => {
    const { calls } = await renderClientPage(<Row item={CHARGED} to="/c/acme/integrations#caller-messages" />, {
      "/v1/me": OWNER_ME,
      [`POST ${READ}`]: {},
    });
    expect(screen.getByRole("link", { name: "See the “Save our number” switch" }).getAttribute("href")).toBe("/c/acme/integrations#caller-messages");
    const gotIt = screen.getByRole("button", { name: "Got it" });
    await waitFor(() => expect(gotIt.matches(":disabled")).toBe(false));
    fireEvent.click(gotIt);
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === READ)).toBe(true));
  });

  it("is the owner's to put away, not an operator's", async () => {
    await renderClientPage(<Row item={CHARGED} to={null} />, {
      "/v1/me": { ...OWNER_ME, impersonating: true, withheld_acts: ["integrations.connect"] },
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Got it" }).matches(":disabled")).toBe(true));
  });
});
