import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Actions } from "@/app/c/[slug]/agents/actions/Actions";
import { SharedSetups } from "@/app/c/[slug]/integrations/SharedSetups";
import { accountFix } from "@/app/c/[slug]/agents/actions/jobs";
import { OAUTH_RETURN_KEY, noteOAuthReturn } from "@/app/c/[slug]/integrations/oauthReturn";
import type { ActionTool, ActionsSettings, IntegrationCredential } from "@/lib/api/actions";
import { useClientSession } from "@/lib/api/session";

import { OWNER_ME } from "./fixtures/sharedReads";
import { noReply, renderClientPage } from "./harness";
import { noneReady, notShared, unusedSetup } from "./fixtures/actions";

/**
 * AN ACTION WITH NO ACCOUNT. The server refuses to save one (`action_credential_required`),
 * so the form does not offer "Turn it on" until an account is chosen, and a stored action
 * that lost its account offers the one press that fixes it beside the sentence saying so.
 */

const ZOHO: IntegrationCredential = {
  id: "cred-zoho",
  kind: "zoho_crm",
  label: "sri@example.in",
  last_four: "e.in",
  non_secret: null,
  version: 1,
  created_at: "2026-09-01T04:00:00Z",
  updated_at: "2026-09-01T04:00:00Z",
};

const CRM: ActionTool = {
  ...notShared, id: "tool-crm",
  agent_id: "agent-1",
  name: "save_to_crm",
  kind: "crm",
  provider: "zoho",
  trigger: "during_call",
  description: "Saves the caller as a lead in the CRM.",
  enabled: true,
  params: [],
  config: { module: "Leads", fields: [] },
  credential_id: null,
  pre_call_message: null,
};

const EMPTY: ActionsSettings = { ...noneReady, api_actions_enabled: true, calendar_available: true, tools: [] };

function Shared() {
  return <SharedSetups session={useClientSession()} canWrite />;
}

function Panel() {
  const session = useClientSession();
  return <Actions agentId="agent-1" session={session} />;
}

function routes(credentials: IntegrationCredential[], settings: ActionsSettings) {
  return {
    "/v1/me": OWNER_ME,
    "/v1/agents/agent-1/actions": settings,
    "/v1/agents/agent-1/actions/tool-crm/log": [],
    "/v1/integrations/credentials": credentials,
    "/v1/integrations/connections/status": {
      google_calendar: false,
      google_sheets: false,
      zoho_crm: true,
      hubspot: false,
      sheets_share_with: null,
    },
    // The captured details the form offers; not what these tests are about.
    "/v1/agents/agent-1": noReply(),
  };
}

async function openCrmForm() {
  fireEvent.click(await screen.findByRole("button", { name: "Add an integration" }));
  fireEvent.click(await screen.findByRole("button", { name: /Save callers to Zoho/ }));
}

describe("setting up an integration that needs an account", () => {
  it("holds Save, says why, and sends nothing while no account is chosen", async () => {
    const { calls } = await renderClientPage(<Shared />, routes([], EMPTY));
    await openCrmForm();
    const save = await screen.findByRole("button", { name: "Save" });
    expect(save.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText(/Choose an account first\./)).toBeTruthy();

    fireEvent.click(save);
    await new Promise((settle) => setTimeout(settle, 0));
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("offers Save once an account is there", async () => {
    await renderClientPage(<Shared />, routes([ZOHO], EMPTY));
    await openCrmForm();
    await screen.findByText("Zoho · sri@example.in");
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" }).getAttribute("aria-disabled")).toBeNull());
    expect(screen.queryByText(/Choose an account first\./)).toBeNull();
  });
});

describe("a stored action that is not connected", () => {
  const CONNECT = "Connect the account for Save callers to Zoho or HubSpot";

  it("opens the form with another account in place, where there is one to choose", async () => {
    const held = { ...CRM, ...unusedSetup, credential_id: "cred-gone", id: "setup-crm" };
    await renderClientPage(<Shared />, { ...routes([ZOHO], EMPTY), "/v1/action-setups": [held] });
    expect(await screen.findByText("Not connected")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: CONNECT }));
    expect(await screen.findByText("Zoho · sri@example.in"), "in place of the one that is gone").toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("says Connect on its row and starts the sign-in, still opening from the menu beside it", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
    const { calls } = await renderClientPage(<Panel />, {
      ...routes([], { ...EMPTY, tools: [CRM] }),
      "/v1/integrations/oauth/zoho_crm/connect": { authorize_url: "https://accounts.zoho.in/oauth" },
    });
    const connect = await screen.findByRole("button", { name: CONNECT });
    expect(connect.textContent).toContain("Connect");
    expect(screen.getByRole("button", { name: /^More actions for Save callers/ })).toBeTruthy();
    fireEvent.click(connect);
    await waitFor(() => expect(open).toHaveBeenCalledWith("https://accounts.zoho.in/oauth", "whyb-connect", expect.any(String)));
    expect(calls.some((c) => c.path.endsWith("/oauth/zoho_crm/connect"))).toBe(true);
    open.mockRestore();
  });

  it("renews the same account where it stopped working, and the action works again", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
    const stopped = { ...CRM, credential_id: ZOHO.id, stopped: "Zoho CRM stopped working" };
    const { calls } = await renderClientPage(<Panel />, {
      ...routes([ZOHO], { ...EMPTY, tools: [stopped] }),
      "/v1/integrations/oauth/zoho_crm/connect": { authorize_url: "https://accounts.zoho.in/oauth" },
      "POST /v1/integrations/oauth/zoho_crm/callback": ZOHO,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Reconnect the account for Save callers to Zoho or HubSpot" }));
    await waitFor(() => expect(open).toHaveBeenCalled());
    noteOAuthReturn("zoho", { code: "c", state: "s", accountsServer: null });
    const reads = calls.filter((c) => c.path.endsWith("/agents/agent-1/actions")).length;
    window.dispatchEvent(new StorageEvent("storage", { key: OAUTH_RETURN_KEY }));
    await waitFor(() => {
      const sent = calls.find((c) => c.path.endsWith("/oauth/zoho_crm/callback"));
      expect(JSON.parse(sent?.body ?? "{}").replaces).toBe(ZOHO.id);
      expect(calls.filter((c) => c.path.endsWith("/agents/agent-1/actions")).length).toBeGreaterThan(reads);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    open.mockRestore();
  });
});

describe("how an action's account is mended", () => {
  const accounts = [ZOHO, { ...ZOHO, id: "cred-wa", kind: "meta_cloud" }, { ...ZOHO, id: "cred-rzp", kind: "razorpay" }];
  const on = (over: Partial<ActionTool>) => accountFix({ ...CRM, ...over }, accounts);

  it("goes where that account is kept, and nowhere when the account is not the problem", () => {
    const refused = { stopped: "WhatsApp stopped working", config: { template: "app_link" } };
    expect(on({ kind: "whatsapp", provider: "meta_cloud", credential_id: "cred-wa", ...refused })).toEqual({
      label: "Reconnect",
      onIntegrations: "whatsapp",
    });
    expect(on({ kind: "sheets", provider: "google" })).toEqual({ label: "Connect", signInTo: "google_sheets" });
    expect(accountFix({ ...CRM, kind: "payment_link", provider: "razorpay" }, [])).toEqual({
      label: "Connect",
      onIntegrations: "keys",
    });
    expect(on({ kind: "payment_link", provider: "razorpay", credential_id: "cred-rzp" })).toEqual({ label: "Connect" });
    expect(on({ kind: "whatsapp", provider: "meta_cloud", credential_id: "cred-wa" })).toBeNull();
    expect(on({ kind: "custom_api", provider: null, config: { url: "https://a.in" }, stopped: "It cannot run" })).toBeNull();
    expect(on({ credential_id: ZOHO.id })).toBeNull();
    expect(accountFix(CRM, undefined), "not while the accounts load").toBeNull();
  });
});

describe("an action whose spreadsheet is gone", () => {
  it("sends the owner to choose it again, not to sign in to an account that works", async () => {
    const lost = {
      ...CRM,
      credential_id: ZOHO.id,
      stopped: "“Look up the caller” cannot open its spreadsheet",
      stopped_href: "/integrations#setup-setup-1",
    };
    await renderClientPage(<Panel />, routes([ZOHO], { ...EMPTY, tools: [lost] }));
    const again = await screen.findByRole("link", { name: /^Choose again/ });
    expect(again.getAttribute("href")).toMatch(/\/integrations#setup-setup-1$/);
    expect(screen.queryByRole("button", { name: /^Reconnect/ })).toBeNull();
  });
});
