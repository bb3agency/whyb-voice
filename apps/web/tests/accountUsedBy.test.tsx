import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { UsedBy, WhatStops } from "@/app/c/[slug]/integrations/UsedBy";
import { WhatsAppSection } from "@/app/c/[slug]/integrations/whatsapp/WhatsAppSection";
import { useWhatsAppState } from "@/app/c/[slug]/integrations/whatsapp/WhatsAppEntry";
import type { CredentialUsage } from "@/lib/api/actions";
import { useClientSession } from "@/lib/api/session";

import { chooseIn } from "./campaignFixtures";
import { OWNER_ME } from "./fixtures/sharedReads";
import { ACCOUNT, WHATSAPP_CONNECTED } from "./fixtures/whatsapp";
import { noReply, renderClientPage } from "./harness";

/** WHO USES AN ACCOUNT: on its row, and by name in the question before it is disconnected. */

const agents = (...names: string[]) => names.map((name, i) => ({ id: `a${i}`, name }));
const use = (over: Partial<CredentialUsage> = {}): CredentialUsage => ({
  credential_id: "cred-meta",
  agents: agents("Varsha", "Kiran"),
  actions: ["send_whatsapp_message"],
  sheets: 0,
  caller_messages: [],
  team_numbers: 0,
  follow_ups: 0,
  bookings: false,
  ...over,
});

describe("who uses an account", () => {
  it("names the agents, counts the sheets, and claims nothing it does not know", async () => {
    const { rerender } = await renderClientPage(<UsedBy usage={[use()]} ids={["cred-meta"]} />, {});
    expect(screen.getByText("Used by Varsha and Kiran")).toBeTruthy();
    rerender(<UsedBy usage={[use({ sheets: 2 })]} ids={["cred-meta"]} />);
    expect(screen.getByText("Used by Varsha and Kiran, and 2 sheets of call results")).toBeTruthy();
    rerender(<UsedBy usage={[use()]} ids={["cred-other"]} />);
    expect(screen.getByText("No agent uses it yet")).toBeTruthy();
    rerender(<UsedBy usage={undefined} ids={["cred-meta"]} />);
    expect(screen.queryByText(/Used by|No agent/)).toBeNull();
  });

  it("leaves no agent unnamed in what a disconnect stops", async () => {
    const all = agents("Varsha", "Kiran", "Anjali", "Ravi", "Asha");
    const { rerender } = await renderClientPage(<WhatStops usage={[use({ agents: all, sheets: 1 })]} id="cred-meta" />, {});
    expect(screen.getByText("Varsha, Kiran, Anjali, Ravi and Asha stop using it on calls now.")).toBeTruthy();
    expect(screen.getByText("Call results stop going to a sheet.")).toBeTruthy();
    rerender(<WhatStops usage={[]} id="cred-meta" />);
    expect(screen.getByText("No agent uses it.")).toBeTruthy();
    rerender(<WhatStops usage={[use({ agents: [], caller_messages: ["missed_call", "save_number"] })]} id="cred-meta" />);
    expect(screen.getByText("“Missed your call” and “Save our number” stop going to your callers.")).toBeTruthy();
    expect(screen.queryByText("No agent uses it.")).toBeNull();
    rerender(<UsedBy usage={[use({ agents: [], caller_messages: ["missed_call"] })]} ids={["cred-meta"]} />);
    expect(screen.getByText("Used by your “Missed your call” message")).toBeTruthy();
    rerender(<WhatStops usage={undefined} id="cred-meta" />);
    expect(screen.getByText("What uses it stops on your agents now.")).toBeTruthy();
  });
});

describe("the calendar bookings are kept in", () => {
  it("is used by them, with no agent booking in it, and says what stops when it goes", async () => {
    const usage = [use({ credential_id: "g1", agents: [], actions: [], bookings: true })];
    const { rerender } = await renderClientPage(<UsedBy usage={usage} ids={["g1"]} bookings="appointments" />, {});
    expect(screen.getByText("Used by your appointments")).toBeTruthy();
    rerender(<WhatStops usage={usage} id="g1" bookings="appointments" />);
    expect(screen.getByText("Your appointments are no longer kept in this calendar. Reminder calls go on.")).toBeTruthy();
    expect(screen.queryByText("No agent uses it.")).toBeNull();
  });
});

describe("the WhatsApp number", () => {
  const routes = {
    "/v1/me": OWNER_ME,
    "/v1/whatsapp": WHATSAPP_CONNECTED,
    "/v1/whatsapp/templates": [],
    "/v1/integrations/credentials/usage": [use()],
    "/v1/whatsapp/profile-form": noReply(),
    [`/v1/whatsapp/accounts/${ACCOUNT.id}/profile`]: noReply(),
    [`/v1/whatsapp/accounts/${ACCOUNT.id}/history`]: noReply(),
  };

  it("says in its row who uses it, through the key the connection holds", async () => {
    const Row = () => {
      const session = useClientSession();
      const { connections } = useWhatsAppState(session, []);
      return <WhatsAppSection session={session} canWrite usedBy={<UsedBy usage={[use()]} ids={connections} />} onPasteKey={() => undefined} />;
    };
    await renderClientPage(<Row />, routes);
    expect(await screen.findByText("Used by Varsha and Kiran")).toBeTruthy();
  });

  it("names them before it is disconnected", async () => {
    const Section = () => <WhatsAppSection session={useClientSession()} canWrite onPasteKey={() => undefined} />;
    await renderClientPage(<Section />, routes);
    await chooseIn(/^More actions for /, "Disconnect");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Varsha and Kiran stop using it on calls now.")).toBeTruthy();
  });
});
