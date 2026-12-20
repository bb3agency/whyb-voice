import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Row } from "@/app/c/[slug]/attention/rows";
import type { AttentionItem } from "@/lib/api/attention";

import { OWNER_ME } from "./fixtures/sharedReads";
import { renderClientPage } from "./harness";

const item = (rule: string): AttentionItem => ({
  kind: "whatsapp_stopped",
  id: rule,
  title: "WhatsApp is not sending",
  detail: "Connect it again to start it.",
  rule,
  occurred_at: "2026-12-20T05:00:00Z",
  href: "/integrations#whatsapp",
});

describe("a WhatsApp that stopped sending, in Needs attention", () => {
  it.each([
    ["whatsapp_reconnect", "Reconnect"],
    ["whatsapp_expiring", "Reconnect"],
    ["whatsapp_payment", "Fix payment"],
    ["whatsapp_setup", "Finish set-up"],
    ["whatsapp_stopped", "See what's wrong"],
    ["whatsapp_refused", "See the message"],
    ["whatsapp_removed", "Send it again"],
    ["whatsapp_unsent", "Send it again"],
  ])("names the one fix for %s", async (rule, action) => {
    await renderClientPage(<Row item={item(rule)} to="/c/acme/integrations#whatsapp" />, { "/v1/me": OWNER_ME });
    expect(screen.getByText(action)).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });
});
