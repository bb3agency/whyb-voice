import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { changeFrom, draftOf } from "@/app/c/[slug]/integrations/whatsapp/ProfileCard";
import { draftWebsites, withScheme } from "@/app/c/[slug]/integrations/whatsapp/ProfileFields";
import { connectionSteps, headline } from "@/app/c/[slug]/integrations/whatsapp/steps";
import IntegrationsPage from "@/app/c/[slug]/integrations/page";
import { initialsOf } from "@/components/ui";
import type { WhatsAppAccount, WhatsAppProfile } from "@/lib/api/whatsapp";

import {
  ACCOUNT,
  PROFILE,
  TEMPLATES,
  WHATSAPP_CONNECTED,
  WHATSAPP_DETAIL_ROUTES,
  WHATSAPP_READY,
} from "./fixtures/whatsapp";
import { chooseIn } from "./campaignFixtures";
import { problem, renderClientPage, type Routes } from "./harness";
import { everyRowOpen } from "./rows";

everyRowOpen();

vi.mock("@/lib/facebookSignup", async (original) => ({
  ...(await original<typeof import("@/lib/facebookSignup")>()),
  prepareEmbeddedSignup: vi.fn(async () => undefined),
  runEmbeddedSignup: vi.fn(async () => ({ kind: "cancelled", step: null })),
}));
// jsdom decodes no pictures; the square is made by the browser the walk drives.
vi.mock("@/lib/squarePicture", () => ({
  squarePicture: vi.fn(async () => new Blob(["square"], { type: "image/jpeg" })),
}));

const PROFILE_PATH = `/v1/whatsapp/accounts/${ACCOUNT.id}/profile`;

const OWNER = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["org:read", "org:manage"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Lakshmi Traders", slug: "acme", status: "active" },
};

const NEW: Partial<WhatsAppAccount> = {
  name_status: "PENDING_REVIEW",
  name_decided_at: null,
  messages: { total: 12, approved: 3, waiting: 9, last_decided_at: null },
};

function screenWith(account: Partial<WhatsAppAccount>, over: Routes = {}) {
  return renderClientPage(<IntegrationsPage />, {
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
    "/v1/whatsapp/templates": TEMPLATES,
    ...WHATSAPP_DETAIL_ROUTES,
    "/v1/whatsapp": { ...WHATSAPP_CONNECTED, accounts: [{ ...ACCOUNT, ...account }] },
    ...over,
  });
}

describe("an answer without a field this page reads", () => {
  it("costs WhatsApp's own panel, never the page", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { messages: _messages, ...older } = ACCOUNT;
    await screenWith({}, { "/v1/whatsapp": { ...WHATSAPP_CONNECTED, accounts: [older] } });
    expect(await screen.findByRole("button", { name: "Send results somewhere" })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Results go to" })).toBeTruthy();
    quiet.mockRestore();
  });
});

function read(account: Partial<WhatsAppAccount>) {
  const full = { ...ACCOUNT, ...account };
  const steps = connectionSteps(full);
  return { states: steps.map((s) => s.state).join(" "), word: headline(full, steps).text, steps };
}

describe("the five steps and the header's word", () => {
  it("counts what is done, and says Connected only when nothing is waited for", () => {
    expect(read({}).word).toBe("Connected");
    expect(read(NEW)).toMatchObject({
      states: "done done done waiting waiting",
      word: "Setting up, 3 of 5 done",
    });
  });

  it("names what stands in the way before it counts", () => {
    const cases: [Partial<WhatsAppAccount>, string, string][] = [
      [
        { token_state: "invalid", removed_in_meta: true, status: "needs_attention" },
        "Removed in Meta",
        "problem done problem unknown unknown",
      ],
      [{ token_state: "invalid", status: "needs_attention" }, "Reconnect needed", "problem done problem unknown unknown"],
      [
        { registered: false, setup_error: "whatsapp_register_failed", status: "needs_attention" },
        "One step not finished",
        "done problem waiting done done",
      ],
      [
        { webhooks_subscribed: false, setup_error: "whatsapp_subscribe_failed", registered: false },
        "One step not finished",
        "done waiting problem done done",
      ],
      [{ name_status: "DECLINED", name_rejection: "NAME_FORMAT_UNACCEPTABLE" }, "Name declined", "done done done problem done"],
      [{ payment: "problem" }, "Payment problem", "done done done done done"],
      [{ send_block_code: "131031" }, "Cannot send yet", "done done done done done"],
    ];
    for (const [account, word, states] of cases) expect(read(account)).toMatchObject({ word, states });
  });

  it("calls a name Meta has said nothing about unknown, not in review", () => {
    for (const name_status of [null, "NONE", "EXPIRED", "SOMETHING_NEW"]) {
      const step = read({ name_status }).steps[3];
      expect(step.state).toBe("unknown");
      expect(step.line).toBe("Meta has not told us yet.");
    }
  });

  it("keeps the number working while some messages were refused", () => {
    const refused = read({ messages: { total: 12, approved: 10, waiting: 0, last_decided_at: null } });
    expect(refused.word).toBe("Connected");
    expect(refused.steps[4]).toMatchObject({ state: "problem", line: "10 of 12 approved. 2 need you." });
  });
});

describe("the initials shown where there is no picture", () => {
  it("are two letters in English, and one whole letter in any other script", () => {
    expect(initialsOf("lakshmi traders")).toBe("LT");
    expect(initialsOf("")).toBe("");
    // The first code points of these two words side by side are a word nobody wants on a logo.
    const telugu = initialsOf("శ్రీ వెంకటేశ్వర");
    expect(telugu.startsWith("శ")).toBe(true);
    expect(telugu).not.toContain("వ");
  });
});

describe("a profile change", () => {
  it("sends only what was touched, and clears what was emptied", () => {
    const draft = { ...draftOf(PROFILE), description: " Rice and oils. ", email: "" };
    expect(changeFrom(PROFILE, draftOf(PROFILE))).toEqual({});
    expect(changeFrom(PROFILE, draft)).toEqual({ description: "Rice and oils.", email: "" });
  });

  it("starts from what the owner typed before connecting while Meta has not taken it", () => {
    const waiting: WhatsAppProfile = { ...PROFILE, description: null, waiting: { description: "Typed first" } };
    expect(draftOf(waiting).description).toBe("Typed first");
  });

  it("puts https:// in front of an address typed without it", () => {
    expect(withScheme("www.shop.in")).toBe("https://www.shop.in");
    expect(withScheme("http://shop.in")).toBe("http://shop.in");
    expect(draftWebsites({ ...draftOf(PROFILE), website: " ", second_website: "https://b.in" })).toEqual(["https://b.in"]);
  });
});

describe("before connecting", () => {
  it("asks for the business first, shows it as typed, and fills Meta's window with it", async () => {
    const { calls } = await screenWith({}, { "/v1/whatsapp": WHATSAPP_READY, "POST /v1/whatsapp/signup": {
      state: "s",
      app_id: "1",
      config_id: "2",
      graph_version: "v25.0",
      extras: { setup: {} },
    } });
    fireEvent.click(await screen.findByText("I'm new to WhatsApp Business"));
    const name = await screen.findByLabelText("Business name");
    expect((name as HTMLInputElement).value).toBe("Lakshmi Traders");
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "RETAIL" } });
    fireEvent.change(screen.getByLabelText("What you do"), { target: { value: "Rice and oils" } });
    const card = screen.getByRole("group", { name: "How customers see you" });
    expect(within(card).getByText("Rice and oils")).toBeTruthy();
    expect(within(card).getByText("Shopping and Retail")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/whatsapp/signup")).toBe(true));
    const body = JSON.parse(calls.find((c) => c.path === "/v1/whatsapp/signup")?.body ?? "{}");
    expect(body).toMatchObject({
      choice: "new",
      details: { business_name: "Lakshmi Traders", category: "RETAIL", description: "Rice and oils" },
    });
    // Back keeps what was typed.
    fireEvent.click(screen.getByRole("button", { name: /Change your details/ }));
    expect((screen.getByLabelText("What you do") as HTMLTextAreaElement).value).toBe("Rice and oils");
  });

  it("lets every box be empty, and stops a wrong one at the box", async () => {
    await screenWith({}, { "/v1/whatsapp": WHATSAPP_READY, "POST /v1/whatsapp/signup": problem(503, { title: "x", detail: "x" }) });
    fireEvent.click(await screen.findByText("I'm new to WhatsApp Business"));
    const email = await screen.findByLabelText("Email");
    fireEvent.change(email, { target: { value: "not an email" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Enter an email address, like name@example.com.")).toBeTruthy();
    for (const label of ["Business name", "Email", "Address"]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: "" } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("button", { name: "Connect WhatsApp" })).toBeTruthy();
  });
});

/** Opens what Meta holds, under "Customers see your name…". */
const openProfile = async () => fireEvent.click(await screen.findByRole("button", { name: /^Change ?: how customers see you/ }));

describe("a connected number", () => {
  it("shows the steps with what each waits for", async () => {
    await screenWith(NEW);
    // On the account's box and on its row, and in full inside the row.
    expect(await screen.findAllByText("3 of 5 done", { selector: "[data-pill]" })).toHaveLength(2);
    expect(screen.getByText("Setting up, 3 of 5 done")).toBeTruthy();
    expect(screen.getByText("Business name, Ready-made messages")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "See the steps" }));
    expect(screen.getByText("In review at Meta.")).toBeTruthy();
    expect(screen.getByText("3 of 12 approved. Meta takes up to 24 hours.")).toBeTruthy();
  });

  it("says why the name was declined and where to change it", async () => {
    await screenWith({ name_status: "DECLINED", name_rejection: "NAME_FORMAT_UNACCEPTABLE" });
    expect(await screen.findAllByText("Name declined")).toHaveLength(3);
    expect(screen.getByText(/Declined. Meta does not allow the way it is written./)).toBeTruthy();
    expect(screen.queryByText(/NAME_FORMAT/)).toBeNull();
    expect(screen.getAllByRole("link", { name: "Change the name in Meta" })).toHaveLength(1);
  });

  it("says the owner removed us in Meta, and offers one way back", async () => {
    await screenWith({
      status: "needs_attention",
      token_state: "invalid",
      removed_in_meta: true,
      setup_error: "whatsapp_token_invalid",
      account_alert: "PARTNER_APP_UNINSTALLED",
      account_alert_at: "2026-12-18T06:00:00Z",
    });
    expect(await screen.findByText("You removed WHYB Voice in Meta")).toBeTruthy();
    expect(screen.getByText("Nothing is sent now. Your number is still yours.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Reconnect WhatsApp" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Finish set-up/ })).toBeNull();
    // What Meta said before the removal is not shown as how things are.
    expect(screen.getByText("Not known now")).toBeTruthy();
    expect(screen.queryByText("Quality high")).toBeNull();
    expect(screen.queryByText("12 of 12 approved.")).toBeNull();
    await chooseIn(/^More actions for \+91/, "Disconnect");
    expect(await screen.findByText("Nothing is being sent from this number now.")).toBeTruthy();
  });

  it("lists a message once, with a refused language in sight and the rest a tap away", async () => {
    const [te] = TEMPLATES;
    const three = [
      te,
      { ...te, id: "t-hi", language: "hi", status: "rejected", rejection_code: "INVALID_FORMAT" },
      { ...te, id: "t-en", language: "en", body: "Here is the link you asked for, {{1}}. Thank you." },
    ];
    await screenWith({}, { "/v1/whatsapp/templates": three });
    expect(await screen.findAllByText("Payment link")).toHaveLength(1);
    expect(screen.getByText("Telugu, Hindi, English")).toBeTruthy();
    expect(screen.getByText("2 of 3 approved")).toBeTruthy();
    expect(screen.getByText("Rejected by Meta")).toBeTruthy();
    expect(screen.getByText(/Start and end with your own words/)).toBeTruthy();
    expect(screen.queryByText(/Here is the link/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Read Payment link" }));
    const english = screen.getAllByRole("figure").at(-1);
    expect(english?.textContent).toContain("Here is the link you asked for, your order");
  });

  it("calls payment working only from a message Meta billed, and a refusal a problem with one button", async () => {
    const first = await screenWith({});
    expect(await screen.findByText("Not confirmed")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add in Meta: payment" })).toBeTruthy();
    first.unmount();
    const second = await screenWith({ payment: "working", last_charged_at: "2026-12-18T06:00:00Z" });
    expect(await screen.findByText("Working")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "About paying for messages" }));
    expect(screen.getByText(/Meta last billed a message on/)).toBeTruthy();
    second.unmount();
    await screenWith({
      payment: "problem",
      payment_error_at: "2026-12-18T06:00:00Z",
      last_send_error: "131042",
      last_send_error_at: "2026-12-18T06:00:00Z",
    });
    expect(await screen.findAllByText("Payment problem")).toHaveLength(3);
    expect(screen.getByRole("link", { name: "Fix in Meta: payment" })).toBeTruthy();
    // Said once: the failed message is the same fact.
    expect(screen.queryByText("Last message not delivered")).toBeNull();
  });

  it("says a profile it could not read is unread, not empty", async () => {
    let state = "unavailable";
    await screenWith({}, { [PROFILE_PATH]: () => ({ ...PROFILE, state }) });
    expect(await screen.findByText("Meta did not show us your profile just now.")).toBeTruthy();
    expect(screen.queryByText(/No details yet/)).toBeNull();
    state = "ok";
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await openProfile();
    expect(await screen.findByText("Shopping and Retail")).toBeTruthy();
  });

  it("keeps what was typed when Meta refuses a save, and shows Meta's reason", async () => {
    let refused = true;
    const { calls } = await screenWith(
      {},
      {
        [`PATCH ${PROFILE_PATH}`]: () =>
          refused
            ? problem(422, { title: "We cannot do that", detail: "Meta did not accept this. Meta says: Use a real web address." })
            : { ...PROFILE, description: "Rice only" },
      },
    );
    await openProfile();
    const edit = await screen.findByRole("button", { name: "Edit details" });
    await waitFor(() => expect(edit.hasAttribute("disabled")).toBe(false));
    fireEvent.click(edit);
    const drawer = await screen.findByRole("dialog", { name: "Edit details" });
    const what = within(drawer).getByLabelText("What you do") as HTMLTextAreaElement;
    expect(within(drawer).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(what, { target: { value: "Rice only" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    expect(await within(drawer).findByText(/Use a real web address/)).toBeTruthy();
    expect(what.value).toBe("Rice only");
    refused = false;
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit details" })).toBeNull());
    const sent = calls.filter((c) => c.method === "PATCH");
    expect(JSON.parse(sent[1]?.body ?? "{}")).toEqual({ description: "Rice only" });
  });

  it("opens what was sent, with numbers by their last four digits", async () => {
    await screenWith({});
    fireEvent.click(await screen.findByRole("button", { name: "See the messages sent" }));
    const drawer = await screen.findByRole("dialog", { name: "Messages we sent" });
    expect((await within(drawer).findByRole("link", { name: "Ravi" })).getAttribute("href")).toContain("/c/acme/leads/");
    expect(within(drawer).getByText("Number ending 7890")).toBeTruthy();
    expect(within(drawer).getByText(/Payment link. To one person./)).toBeTruthy();
    expect(within(drawer).getByText("Not delivered")).toBeTruthy();
  });

  it("keeps an operator's view on the way from a sent message to its lead", async () => {
    window.history.replaceState(null, "", "/c/acme/integrations?view=admin");
    await screenWith({});
    fireEvent.click(await screen.findByRole("button", { name: "See the messages sent" }));
    const drawer = await screen.findByRole("dialog", { name: "Messages we sent" });
    const lead = await within(drawer).findByRole("link", { name: "Ravi" });
    expect(new URL(lead.getAttribute("href") ?? "", "https://app.whybvoice.com").searchParams.get("view")).toBe("admin");
    window.history.replaceState(null, "", "/c/acme/integrations");
  });

  it("sets a new PIN after asking, and shows it once", async () => {
    await screenWith({}, { [`POST /v1/whatsapp/accounts/${ACCOUNT.id}/pin`]: { pin: "402817" } });
    const set = (await screen.findByRole("button", { name: "Set a new PIN" })) as HTMLButtonElement;
    await waitFor(() => expect(set.disabled).toBe(false));
    fireEvent.click(set);
    const asks = await screen.findByRole("dialog", { name: "Set a new PIN?" });
    expect(within(asks).getByText("The old PIN stops working. We show the new one once.")).toBeTruthy();
    fireEvent.click(within(asks).getByRole("button", { name: "Set a new PIN" }));
    expect(await screen.findByText("402817")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "I saved it" }));
    expect(screen.queryByText("402817")).toBeNull();
  });

  it("offers no new PIN for a number kept on the phone's app", async () => {
    await screenWith({ onboarding: "business_app" });
    await screen.findByText("Messages sent from this number");
    expect(screen.queryByRole("button", { name: "Set a new PIN" })).toBeNull();
  });

  it("changes nothing for somebody who may only look", async () => {
    await screenWith({}, { "/v1/me": { ...OWNER, role: "staff", permissions: ["org:read"] } });
    await openProfile();
    const edit = await screen.findByRole("button", { name: "Edit details" });
    for (const button of [edit, screen.getByRole("button", { name: /Check now/ })]) {
      expect(button.hasAttribute("disabled")).toBe(true);
    }
    fireEvent.keyDown(screen.getByRole("button", { name: /^More actions for \+91/ }), { key: "Enter" });
    expect((await screen.findByRole("menuitem", { name: "Disconnect" })).getAttribute("aria-disabled")).toBe("true");
  });
});

describe("WhatsApp in the list of accounts", () => {
  const row = async (over: Routes = {}, account: Partial<WhatsAppAccount> = {}) => {
    await screenWith(account, over);
    await screen.findByRole("heading", { name: "WhatsApp number" });
    const logo = document.querySelector('li img[src="/brand/services/whatsapp.svg"]');
    return within(logo?.closest("li") as HTMLElement);
  };

  it("stands with the accounts with its row's own word, and leads to the row", async () => {
    const whatsapp = await row({}, NEW);
    expect(await whatsapp.findByText("3 of 5 done")).toBeTruthy();
    const line = screen.getByRole("heading", { name: "WhatsApp number" }).parentElement as HTMLElement;
    expect(line.textContent).toContain(String(ACCOUNT.display_phone_number));
    const target = whatsapp.getByRole("link", { name: "Manage WhatsApp" }).getAttribute("href");
    expect(document.getElementById(String(target).slice(1))).toBeTruthy();
  });

  it("offers to connect when there is none", async () => {
    const whatsapp = await row({ "/v1/whatsapp": WHATSAPP_READY });
    expect(await whatsapp.findByRole("link", { name: "Connect WhatsApp" })).toBeTruthy();
    expect(whatsapp.queryByText("Connected")).toBeNull();
  });

  it("is connected by a pasted provider key", async () => {
    const whatsapp = await row({
      "/v1/whatsapp": WHATSAPP_READY,
      "/v1/integrations/credentials": [
        { id: "k1", kind: "aisensy", label: "Shop number", last_four: "9f2c", version: 1, non_secret: {}, created_at: "2026-12-01T00:00:00Z" },
      ],
    });
    expect(await whatsapp.findByText("Connected")).toBeTruthy();
    const line = screen.getByRole("heading", { name: "WhatsApp number" }).parentElement as HTMLElement;
    expect(line.textContent).toContain("Shop number");
  });

  it("says nothing about the state when it could not be read", async () => {
    const whatsapp = await row({ "/v1/whatsapp": problem(500, { title: "Down", detail: "It is down." }) });
    expect(whatsapp.queryByText(/onnected$/)).toBeNull();
  });
});
