import { focusManager } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import WhatsAppAdminPage from "@/app/admin/ops/whatsapp/page";
import IntegrationsPage from "@/app/c/[slug]/integrations/page";
import { WHATSAPP_ANCHOR, fillTemplate, templateNameFrom, whatsappConnectPath } from "@/lib/api/whatsapp";
import { isMetaOrigin, readSessionMessage } from "@/lib/facebookSignup";

import {
  ACCOUNT,
  ADMIN_WHATSAPP,
  TEMPLATES,
  WHATSAPP_CONNECTED,
  WHATSAPP_DETAIL_ROUTES,
  WHATSAPP_OFF,
  WHATSAPP_READY,
} from "./fixtures/whatsapp";
import { problem, renderAdminPage, renderClientPage, type Routes } from "./harness";
import { everyRowOpen } from "./rows";

everyRowOpen();

// Meta's window runs on facebook.com; here it answers as if the owner finished it.
vi.mock("@/lib/facebookSignup", async (original) => ({
  ...(await original<typeof import("@/lib/facebookSignup")>()),
  runEmbeddedSignup: vi.fn(async () => ({
    kind: "finished",
    result: {
      code: "meta-code",
      event: "FINISH",
      waba_id: "1111",
      phone_number_id: "2222",
      business_id: "3333",
    },
  })),
}));

const OWNER = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["org:read", "org:manage"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Lakshmi Traders", slug: "acme", status: "active" },
};

/** Connected, with a standard template still unsent: the server stamps the set only once every one has gone. */
const UNSEEDED = { ...WHATSAPP_CONNECTED, accounts: [{ ...ACCOUNT, templates_submitted: false }] };

/** "I'm new", then the business details, as they were suggested. */
async function pastTheDetails(): Promise<void> {
  fireEvent.click(await screen.findByText("I'm new to WhatsApp Business"));
  fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
}

const SIGNUP = {
  state: "state-1",
  app_id: "123456",
  config_id: "654321",
  graph_version: "v25.0",
  extras: { setup: {} },
};

function routes(over: Routes = {}): Routes {
  return {
    "/v1/me": OWNER,
    "/v1/integrations/credentials": [],
    "/v1/integrations/connections/status": {
      google_calendar: false,
      google_sheets: false,
      zoho_crm: false,
      hubspot: false,
    },
    "/v1/integrations/endpoints": [],
    "/v1/integrations/deliveries": [],
    "/v1/integrations/events": { events: ["lead.created"], sheets_delivery_available: false },
    ...WHATSAPP_DETAIL_ROUTES,
    "/v1/whatsapp": WHATSAPP_OFF,
    ...over,
  };
}

describe("Meta's window messages", () => {
  it("are read only from facebook.com and its subdomains", () => {
    expect(isMetaOrigin("https://www.facebook.com")).toBe(true);
    expect(isMetaOrigin("https://facebook.com")).toBe(true);
    expect(isMetaOrigin("https://evilfacebook.com")).toBe(false);
    expect(isMetaOrigin("http://www.facebook.com")).toBe(false);
    const data = JSON.stringify({
      type: "WA_EMBEDDED_SIGNUP",
      event: "FINISH",
      data: { waba_id: "1", phone_number_id: "2", business_id: "3" },
    });
    expect(readSessionMessage("https://www.facebook.com", data)?.waba_id).toBe("1");
    expect(readSessionMessage("https://evilfacebook.com", data)).toBeNull();
    expect(readSessionMessage("https://www.facebook.com", "{not json")).toBeNull();
  });
});

describe("a template's name and preview", () => {
  it("names the template the way Meta accepts and previews it with the examples", () => {
    expect(templateNameFrom("Order ready!")).toBe("order_ready");
    expect(fillTemplate("Hi {{1}}, thank you.", ["Ravi"])).toBe("Hi Ravi, thank you.");
  });
});

describe("Integrations > WhatsApp", () => {
  it("is the place a Connect WhatsApp link elsewhere lands on", async () => {
    await renderClientPage(<IntegrationsPage />, routes());
    const section = await screen.findByRole("heading", { name: "WhatsApp number" });
    expect(section.closest(`#${WHATSAPP_ANCHOR}`)).not.toBeNull();
    expect(whatsappConnectPath("acme")).toBe(`/c/acme/integrations#${WHATSAPP_ANCHOR}`);
  });

  it("shows the provider guides, not a dead button, until Meta is set up", async () => {
    await renderClientPage(<IntegrationsPage />, routes());
    expect(await screen.findByText("Connecting through Meta is not switched on yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect WhatsApp" })).toBeNull();
    expect(screen.getByLabelText("Menu path: Manage, then API Key")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Interakt" }));
    expect(screen.getByLabelText("Menu path: Settings, then Developer Settings")).toBeTruthy();
  });

  it("asks how the business uses WhatsApp, and hides the Business app choice while coexistence is off", async () => {
    await renderClientPage(
      <IntegrationsPage />,
      routes({ "/v1/whatsapp": WHATSAPP_READY, "POST /v1/whatsapp/signup": SIGNUP }),
    );
    expect(await screen.findByText("I'm new to WhatsApp Business")).toBeTruthy();
    expect(screen.queryByText("I use the WhatsApp Business app and want to keep it")).toBeNull();
    await pastTheDetails();
    expect(screen.getByText(/UPI or a card, to pay Meta per message. We add nothing./)).toBeTruthy();
    // Said before the SIM is given up to it, not after a customer has written back.
    expect(screen.getByText("This number only sends. We do not show you what people write back to it.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See Meta’s prices" }).getAttribute("href")).toContain(
      "developers.facebook.com",
    );
  });

  it("keeps the typed details when the owner looks at the other ways to connect", async () => {
    await renderClientPage(<IntegrationsPage />, routes({ "/v1/whatsapp": WHATSAPP_READY }));
    fireEvent.click(await screen.findByText("I'm new to WhatsApp Business"));
    fireEvent.change(await screen.findByLabelText("Business name"), { target: { value: "Lakshmi Rice" } });
    fireEvent.click(screen.getByRole("button", { name: "← Other ways to connect" }));
    fireEvent.click(await screen.findByText("I'm new to WhatsApp Business"));
    expect(((await screen.findByLabelText("Business name")) as HTMLInputElement).value).toBe("Lakshmi Rice");
  });

  it("keeps the typed details on the screen when a later read fails, and says the read failed", async () => {
    let failing = false;
    const down = problem(503, { title: "Service unavailable", detail: "We could not check your WhatsApp." });
    const form = WHATSAPP_DETAIL_ROUTES["/v1/whatsapp/profile-form"];
    const { calls } = await renderClientPage(
      <IntegrationsPage />,
      routes({
        "/v1/whatsapp": () => (failing ? down : WHATSAPP_READY),
        "/v1/whatsapp/profile-form": () => (failing ? down : form),
      }),
    );
    fireEvent.click(await screen.findByText("I'm new to WhatsApp Business"));
    const name = (await screen.findByLabelText("Business name")) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "Lakshmi Rice" } });
    failing = true;
    const before = calls.length;
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(calls.length).toBeGreaterThan(before));
    expect(await screen.findByText("We could not check your WhatsApp.")).toBeTruthy();
    expect((screen.getByLabelText("Business name") as HTMLInputElement).value).toBe("Lakshmi Rice");
    focusManager.setFocused(undefined);
  });

  it("shows what Meta's window asks, page by page, with what the owner typed already in it", async () => {
    await renderClientPage(
      <IntegrationsPage />,
      routes({ "/v1/whatsapp": WHATSAPP_READY, "POST /v1/whatsapp/signup": SIGNUP }),
    );
    await pastTheDetails();
    const guide = screen.getByRole("region", { name: "What Meta asks you" });
    const next = within(guide).getByRole("button", { name: "Next step" });
    const back = within(guide).getByRole("button", { name: "Back" });
    expect(back.hasAttribute("disabled")).toBe(true);
    const seen: string[] = [];
    for (;;) {
      const title = within(guide).getByRole("heading", { level: 4 });
      if (seen.length > 0) expect(document.activeElement).toBe(title);
      seen.push(title.textContent ?? "");
      // A picture, never a form: nothing in it can be pressed, typed in or read as Meta's own.
      const drawing = guide.querySelector("figure > [aria-hidden]");
      expect(drawing?.querySelectorAll("a, button, input, select, [tabindex]")).toHaveLength(0);
      expect(guide.querySelector("figcaption")?.textContent).toMatch(/^Example of Meta's .*You fill in the real one\.$/);
      if (title.textContent === "Check your details") {
        expect(drawing?.textContent).toContain("Lakshmi Traders");
        expect(drawing?.textContent).toContain("owner@lakshmi.example");
      }
      if (next.hasAttribute("disabled")) break;
      fireEvent.click(next);
    }
    expect(seen).toEqual([
      "Start",
      "Add your number",
      "Type the code",
      "Choose your business",
      "Check your details",
      "Confirm",
      "Finish",
      "Then add money in Meta",
    ]);
    fireEvent.click(back);
    expect(within(guide).getByRole("heading", { level: 4 }).textContent).toBe("Finish");
  });

  it("connects through Meta and shows the PIN once", async () => {
    const { calls } = await renderClientPage(
      <IntegrationsPage />,
      routes({
        "/v1/whatsapp": WHATSAPP_READY,
        "POST /v1/whatsapp/signup": SIGNUP,
        "POST /v1/whatsapp/connect": { account: ACCOUNT, pin: "482913", failed_step: null },
        "/v1/whatsapp/templates": TEMPLATES,
      }),
    );
    await pastTheDetails();
    const connectButton = screen.getByRole("button", { name: "Connect WhatsApp" });
    // Enabled once the state and Meta's SDK are prepared, so the click opens the window at once.
    await waitFor(() => expect(connectButton.hasAttribute("disabled")).toBe(false));
    fireEvent.click(connectButton);
    expect(await screen.findByText("482913")).toBeTruthy();
    const connect = calls.find((c) => c.path === "/v1/whatsapp/connect");
    await waitFor(() => expect(connect).toBeTruthy());
    expect(JSON.parse(connect?.body ?? "{}")).toMatchObject({
      state: "state-1",
      code: "meta-code",
      waba_id: "1111",
      details: { business_name: "Lakshmi Traders", email: "owner@lakshmi.example" },
    });
  });

  it("lets the owner retry when getting ready for Meta failed", async () => {
    let failing = true;
    await renderClientPage(
      <IntegrationsPage />,
      routes({
        "/v1/whatsapp": WHATSAPP_READY,
        "POST /v1/whatsapp/signup": () =>
          failing
            ? problem(503, { type: "about:blank", title: "Unavailable", status: 503, detail: "Could not get ready.", retryable: true })
            : SIGNUP,
      }),
    );
    await pastTheDetails();
    await screen.findByText("Could not get ready.");
    const connectButton = screen.getByRole("button", { name: "Connect WhatsApp" });
    expect(connectButton.hasAttribute("disabled")).toBe(true);
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(connectButton.hasAttribute("disabled")).toBe(false));
  });

  it("shows a connected number with its templates in words", async () => {
    await renderClientPage(
      <IntegrationsPage />,
      routes({ "/v1/whatsapp": WHATSAPP_CONNECTED, "/v1/whatsapp/templates": TEMPLATES }),
    );
    // The number's name in the header and on the card of how customers see it.
    expect((await screen.findAllByText("Lakshmi Traders")).length).toBeGreaterThan(0);
    // The sign-in buttons carry a hidden "Connected" success face; the status pills are
    // the ones shown: WhatsApp's row in the list and its own section.
    expect(screen.getAllByText("Connected").filter((el) => !el.closest("[aria-hidden]"))).toHaveLength(2);
    expect(await screen.findByText("Payment link")).toBeTruthy();
    expect(screen.getAllByText("Approved").length).toBeGreaterThan(0);
    expect(screen.getByText("Rejected by Meta")).toBeTruthy();
    // Every standard template reached Meta, so there is nothing to send again.
    expect(screen.queryByRole("button", { name: /Send them again/ })).toBeNull();
  });

  it("offers to send again a standard template that never reached Meta", async () => {
    let finished = 0;
    const unsent = TEMPLATES.map((t, i) => (i === 0 ? { ...t, status: "submit_failed" } : t));
    await renderClientPage(
      <IntegrationsPage />,
      routes({
        "/v1/whatsapp": UNSEEDED,
        "/v1/whatsapp/templates": unsent,
        [`POST /v1/whatsapp/accounts/${ACCOUNT.id}/finish`]: () => {
          finished += 1;
          return { account: ACCOUNT, pin: null, failed_step: null };
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /Send them again/ }));
    await waitFor(() => expect(finished).toBe(1));
  });

  it("says why sending the standard templates again was refused, beside the button", async () => {
    const unsent = TEMPLATES.map((t, i) => (i === 0 ? { ...t, status: "submit_failed" } : t));
    await renderClientPage(
      <IntegrationsPage />,
      routes({
        "/v1/whatsapp": UNSEEDED,
        "/v1/whatsapp/templates": unsent,
        [`POST /v1/whatsapp/accounts/${ACCOUNT.id}/finish`]: problem(422, {
          title: "This WhatsApp account is disconnected.",
          detail: "This WhatsApp account is disconnected.",
        }),
      }),
    );
    const button = await screen.findByRole("button", { name: /Send them again/ });
    fireEvent.click(button);
    const row = button.parentElement as HTMLElement;
    await waitFor(() => expect(row.textContent).toContain("This WhatsApp account is disconnected."));
  });

  // As an edit, not as a new message: a new one of the same name would make one of our own
  // messages the owner's, and the switch that sends it to callers would lose it.
  it("sends an unsent message again as written, as the same message", async () => {
    let answer = "submit_failed";
    const own = { ...TEMPLATES[1], status: "submit_failed", rejection_code: "meta_2" };
    const { calls } = await renderClientPage(
      <IntegrationsPage />,
      routes({
        "/v1/whatsapp": WHATSAPP_CONNECTED,
        "/v1/whatsapp/templates": [own],
        [`PATCH /v1/whatsapp/templates/${own.id}`]: () => ({ ...own, status: answer }),
      }),
    );
    const again = await screen.findByRole("button", { name: "Send order ready to Meta again" });
    fireEvent.click(again);
    // Answered, but Meta still did not take it: never shown as sent.
    expect(await screen.findByText("Meta did not take it. Try again in a few minutes.")).toBeTruthy();
    answer = "pending";
    fireEvent.click(again);
    await waitFor(() => expect(screen.queryByText("Meta did not take it. Try again in a few minutes.")).toBeNull());
    const sent = calls.filter((c) => c.method === "PATCH" && c.path === `/v1/whatsapp/templates/${own.id}`);
    expect(JSON.parse(sent[0]?.body ?? "{}")).toEqual({
      header: null,
      body: own.body,
      footer: null,
      button: null,
      details: own.variables,
    });
  });

  it("shows the refusal when the server will not take the template again", async () => {
    const own = { ...TEMPLATES[1], category: "MARKETING", status: "submit_failed" };
    await renderClientPage(
      <IntegrationsPage />,
      routes({
        "/v1/whatsapp": WHATSAPP_CONNECTED,
        "/v1/whatsapp/templates": [own],
        [`PATCH /v1/whatsapp/templates/${own.id}`]: problem(409, { title: "Meta is checking this message now.", detail: "Meta is checking this message now." }),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Send order ready to Meta again" }));
    expect((await screen.findAllByText("Meta is checking this message now.")).length).toBeGreaterThan(0);
  });

  it("says why a title in another script holds Send back", async () => {
    await renderClientPage(
      <IntegrationsPage />,
      routes({ "/v1/whatsapp": WHATSAPP_CONNECTED, "/v1/whatsapp/templates": TEMPLATES }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add a message" }));
    fireEvent.change(screen.getByLabelText(/What is this message for/), { target: { value: "ఆర్డర్ సిద్ధం" } });
    expect(screen.getByText("Use English letters. The message can be in any language.")).toBeTruthy();
  });

  it("shows the PIN when the set-up step after connecting is what registered the number", async () => {
    const stuck = { ...ACCOUNT, status: "needs_attention", registered: false, setup_error: "whatsapp_register_failed" };
    let step: string | null = "register";
    await renderClientPage(
      <IntegrationsPage />,
      routes({
        "/v1/whatsapp": { ...WHATSAPP_CONNECTED, accounts: [stuck] },
        "/v1/whatsapp/templates": TEMPLATES,
        [`POST /v1/whatsapp/accounts/${ACCOUNT.id}/finish`]: () => ({
          account: stuck,
          pin: step ? null : "551904",
          failed_step: step,
        }),
      }),
    );
    const finish = await screen.findByRole("button", { name: /Finish set-up/ });
    fireEvent.click(finish);
    expect(await screen.findByText("Meta still refused one step. Try again in a few minutes.")).toBeTruthy();
    expect(screen.queryByText("Save your WhatsApp PIN now")).toBeNull();
    step = null;
    fireEvent.click(finish);
    expect(await screen.findByText("551904")).toBeTruthy();
  });
});

describe("Admin > Clients' WhatsApp", () => {
  it("counts this week's connections against Meta's limit", async () => {
    renderAdminPage(<WhatsAppAdminPage />, {
      "/v1/admin/whatsapp": ADMIN_WHATSAPP,
      "/v1/admin/me": {
        user_id: "admin-1",
        realm: "admin",
        role: "superadmin",
        permissions: ["admin:tenants"],
        impersonating: false,
      },
    });
    // Said on the row itself; the bar and what raises the limit are inside, open here (`everyRowOpen`).
    const week = await screen.findByRole("button", { name: "New clients this week" });
    expect(week.closest("[data-fold-row]")?.textContent).toContain("3 of Meta's 10");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuetext")).toBe("3 of 10");
    // The client opens; the number's own verified name is the same, so it is not said again.
    expect(screen.getAllByText("Lakshmi Traders")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Lakshmi Traders" }).getAttribute("href")).toBe("/admin/tenants/t1");
  });

  it.each([
    ["Lakshmi Fashions", "Shown as Lakshmi Fashions"],
    [null, "Name not approved yet"],
  ])("says under the client what callers see when its name there is %s", async (verified_name, said) => {
    const [client] = ADMIN_WHATSAPP.clients;
    renderAdminPage(<WhatsAppAdminPage />, {
      "/v1/admin/whatsapp": {
        ...ADMIN_WHATSAPP,
        clients: [{ ...client, accounts: client.accounts.map((account) => ({ ...account, verified_name })) }],
      },
      "/v1/admin/me": {
        user_id: "admin-1",
        realm: "admin",
        role: "superadmin",
        permissions: ["admin:tenants"],
        impersonating: false,
      },
    });
    expect(await screen.findByText(said)).toBeTruthy();
  });

  it("asks nothing it can only be refused when the admin may not read clients' WhatsApp", async () => {
    const { calls } = renderAdminPage(<WhatsAppAdminPage />, {
      "/v1/admin/whatsapp": problem(403, { title: "Forbidden", detail: "Not allowed to read this." }),
      "/v1/admin/me": {
        user_id: "admin-2",
        realm: "admin",
        role: "support",
        permissions: ["ops:manage"],
        impersonating: false,
      },
    });
    expect(await screen.findByText(/read clients' WhatsApp/)).toBeTruthy();
    // Settle any request the screen fires, then check the restriction stands alone: no
    // refusal box under it and no read sent.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("Not allowed to read this.")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(calls.some((call) => call.path === "/v1/admin/whatsapp")).toBe(false);
  });
});
