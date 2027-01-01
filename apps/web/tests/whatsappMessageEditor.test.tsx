import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import IntegrationsPage from "@/app/c/[slug]/integrations/page";
import type { WhatsAppTemplate } from "@/lib/api/whatsapp";
import {
  buttonProblem,
  detailsIn,
  draftOf,
  inserted,
  numbered,
  ownNames,
  problemOf,
  runsOf,
  toggled,
  type MessageDraft,
} from "@/lib/whatsappMessage";

import { ACCOUNT, TEMPLATES, WHATSAPP_CONNECTED, WHATSAPP_DETAIL_ROUTES } from "./fixtures/whatsapp";
import { problem, renderClientPage, type Routes } from "./harness";
import { everyRowOpen } from "./rows";

everyRowOpen();

const NAME = { label: "Customer's name", example: "Ravi" };
const TIME = { label: "Visit time", example: "Friday, 4 pm" };
const KNOWN = [NAME, TIME];
const draft = (message: string, over: Partial<MessageDraft> = {}): MessageDraft => ({
  title: "",
  message,
  footer: "",
  button: null,
  ...over,
});

describe("a message as its owner writes it", () => {
  it("shows each detail by its name and sends it back as its own number", () => {
    const held = { header: "Visit", body: "Hi {{1}}, come at {{2}}. Thanks.", footer: null, button: null };
    const shown = draftOf(held, KNOWN);
    expect(shown.message).toBe("Hi [Customer's name], come at [Visit time]. Thanks.");
    expect(numbered(shown.message, KNOWN)).toBe(held.body);
    // Moved in the words, each is still filled with its own value.
    expect(numbered("Come at [Visit time], [Customer's name]. Thanks.", KNOWN)).toBe("Come at {{2}}, {{1}}. Thanks.");
    expect(ownNames([TIME, TIME, { label: "a[b]", example: "" }]).map((d) => d.label)).toEqual([
      "Visit time",
      "Visit time 2",
      "a b",
    ]);
  });

  it("says the first thing Meta would refuse", () => {
    const wrong = (message: string, over?: Partial<MessageDraft>) =>
      problemOf(draft(message, over), { known: KNOWN, keep: [TIME] });
    expect(wrong("Hi [Customer's name], come at [Visit time]. Thanks.")).toBeNull();
    expect(wrong("")).toBeNull();
    expect(wrong("Hi [Customer's name]. Thanks.")).toContain("Put back “Visit time”. Customers need it.");
    // Any other may go.
    expect(wrong("Come at [Visit time]. Thanks.")).toBeNull();
    expect(wrong("Hi [Friend], come at [Visit time]. Thanks.")).toContain("“Friend” is not a detail");
    expect(wrong("Hi {{1}}, come at [Visit time]. Thanks.")).toContain("curly brackets");
    expect(wrong("Hi [Customer's name] at [Visit time] or [Visit time]. Thanks.")).toContain("there twice");
    expect(wrong("[Customer's name], come at [Visit time]. Thanks.")).toContain("Start and end");
    expect(wrong("Hi [Customer's name], come at [Visit time].")).toContain("Start and end");
    expect(wrong("Hi [Customer's name], come at [Visit time]. Ok", { title: "*Visit*" })).toContain("title");
  });

  it("checks the button's number and address", () => {
    const call = (value: string) => buttonProblem({ kind: "call", text: "Call us", value });
    const link = (value: string) => buttonProblem({ kind: "link", text: "Open", value });
    expect(call("+91 98765 43210")).toBeNull();
    expect(call("98765")).toContain("country code");
    expect(link("https://lakshmi.example/rice")).toBeNull();
    expect(link("lakshmi.example")).toContain("https://");
    expect(buttonProblem({ kind: "replies", texts: ["Yes", "No"] })).toBeNull();
    expect(buttonProblem({ kind: "replies", texts: ["Yes", " yes "] })).toContain("own words");
    expect(buttonProblem({ kind: "replies", texts: ["Call {{1}}", "No"] })).toContain("detail");
  });

  it("puts styles around the chosen words and takes them off again", () => {
    expect(toggled("Your visit is fixed", 5, 11, "*")).toEqual({ text: "Your *visit* is fixed", from: 6, to: 11 });
    expect(toggled("Your *visit* is fixed", 5, 12, "*").text).toBe("Your visit is fixed");
    expect(runsOf("a *b _c_* 2*3*4")).toEqual([
      { text: "a " },
      { text: "b ", bold: true },
      { text: "c", italic: true, bold: true },
      { text: " 2*3*4" },
    ]);
    expect(inserted("Hi, thanks.", 2, 2, "[Visit time]").text).toBe("Hi [Visit time], thanks.");
    expect(detailsIn("[Visit time] then [Customer's name]", KNOWN)).toEqual([TIME, NAME]);
  });
});

const OWNER = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["org:read", "org:manage"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Lakshmi Traders", slug: "acme", status: "active" },
};

const VISIT: WhatsAppTemplate = {
  ...TEMPLATES[1]!,
  name: "visit_fixed",
  body: "Hi {{1}}, your visit is at {{2}}. Thank you.",
  variables: [NAME, TIME],
  status: "approved",
  rejection_code: null,
};

async function list(templates: WhatsAppTemplate[], over: Routes = {}) {
  return renderClientPage(<IntegrationsPage />, {
    "/v1/me": OWNER,
    "/v1/integrations/credentials": [],
    "/v1/integrations/connections/status": { google_calendar: false, google_sheets: false, zoho_crm: false, hubspot: false },
    "/v1/integrations/endpoints": [],
    "/v1/integrations/deliveries": [],
    "/v1/integrations/events": { events: ["lead.created"], sheets_delivery_available: false },
    ...WHATSAPP_DETAIL_ROUTES,
    "/v1/whatsapp": WHATSAPP_CONNECTED,
    "/v1/whatsapp/templates": templates,
    ...over,
  });
}

async function editor(templates: WhatsAppTemplate[], over: Routes = {}) {
  const shown = await list(templates, over);
  const edit = await screen.findByRole("button", { name: "Edit visit fixed" });
  await waitFor(() => expect(edit.hasAttribute("disabled")).toBe(false));
  fireEvent.click(edit);
  const drawer = await screen.findByRole("dialog", { name: "visit fixed" });
  return { ...shown, drawer, words: within(drawer).queryByLabelText("The message") as HTMLTextAreaElement };
}

const send = (drawer: HTMLElement) => within(drawer).getByRole("button", { name: "Send to Meta" }) as HTMLButtonElement;

describe("changing a message", () => {
  it("sends the new words with every detail on its number, and closes", async () => {
    const { calls, drawer, words } = await editor([VISIT], { [`PATCH /v1/whatsapp/templates/${VISIT.id}`]: VISIT });
    expect(words.value).toBe("Hi [Customer's name], your visit is at [Visit time]. Thank you.");
    expect(send(drawer).disabled).toBe(true);
    fireEvent.change(within(drawer).getByLabelText("Title (optional)"), { target: { value: "Visit fixed" } });
    fireEvent.change(words, { target: { value: "Come at *[Visit time]*, [Customer's name]. Thanks!" } });
    // The server gives reply buttons to a new message only, so they are not offered here.
    expect(within(drawer).queryByRole("radio", { name: "Two reply buttons" })).toBeNull();
    fireEvent.click(within(drawer).getByRole("radio", { name: "Call us" }));
    const preview = within(drawer).getByText("Your customer will read").closest("figure")!;
    expect(preview.textContent).toContain("Come at Friday, 4 pm, Ravi. Thanks!");
    expect(preview.textContent).toContain("Call us");
    fireEvent.click(send(drawer));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "visit fixed" })).toBeNull());
    const sent = calls.find((c) => c.method === "PATCH");
    expect(JSON.parse(sent?.body ?? "{}")).toEqual({
      header: "Visit fixed",
      footer: null,
      button: { kind: "call", text: "Call us", value: ACCOUNT.display_phone_number },
      body: "Come at *{{2}}*, {{1}}. Thanks!",
      details: [NAME, TIME],
    });
  });

  it("changes the words on reply buttons, and neither their number nor their order", async () => {
    const asking = { ...VISIT, origin: "whyb" as const, button: { kind: "replies" as const, texts: ["I'm coming", "Cancel it"] } };
    const { calls, drawer } = await editor([asking], { [`PATCH /v1/whatsapp/templates/${VISIT.id}`]: asking });
    expect(within(drawer).queryByRole("radio")).toBeNull();
    const second = within(drawer).getByLabelText("Button 2");
    fireEvent.change(second, { target: { value: "I'm coming" } });
    expect(within(drawer).getByText("Give each button its own words.")).toBeTruthy();
    expect(send(drawer).disabled).toBe(true);
    fireEvent.change(second, { target: { value: "Can't come" } });
    const preview = within(drawer).getByText("Your customer will read").closest("figure")!;
    expect(preview.textContent).toContain("Can't come");
    fireEvent.click(send(drawer));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    const sent = calls.find((c) => c.method === "PATCH");
    expect(JSON.parse(sent?.body ?? "{}").button).toEqual({ kind: "replies", texts: ["I'm coming", "Can't come"] });
  });

  it("keeps the two a Follow-up's message has, each with its job", async () => {
    const nudge = { ...VISIT, button: { kind: "replies" as const, texts: ["Call me", "Not now"] } };
    const { calls, drawer } = await editor([nudge], { [`PATCH /v1/whatsapp/templates/${VISIT.id}`]: nudge });
    expect(within(drawer).queryByRole("radio")).toBeNull();
    const second = within(drawer).getByLabelText(/^Second button/) as HTMLInputElement;
    expect(second.value).toBe("Not now");
    expect(second.maxLength).toBe(25);
    fireEvent.change(second, { target: { value: "Maybe later" } });
    fireEvent.click(send(drawer));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(JSON.parse(calls.find((c) => c.method === "PATCH")?.body ?? "{}").button).toEqual({ kind: "replies", texts: ["Call me", "Maybe later"] });
  });

  it("lets any detail go, says so, and puts it back with one tap", async () => {
    const { calls, drawer, words } = await editor([VISIT], { [`PATCH /v1/whatsapp/templates/${VISIT.id}`]: VISIT });
    fireEvent.change(words, { target: { value: "Hi, come at [Visit time]. Thank you." } });
    expect(within(drawer).getByText("Taken out: Customer's name. You can put it back any time.")).toBeTruthy();
    expect(send(drawer).disabled).toBe(false);
    words.setSelectionRange(2, 2);
    fireEvent.click(within(drawer).getByRole("button", { name: "Customer's name" }));
    await waitFor(() => expect(words.value).toBe("Hi [Customer's name], come at [Visit time]. Thank you."));
    expect(within(drawer).queryByText(/Taken out/)).toBeNull();
    fireEvent.change(words, { target: { value: "Come at [Visit time]. Thank you." } });
    fireEvent.click(send(drawer));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    // The time keeps its own number, and the name stays listed so it can come back.
    const sent = JSON.parse(calls.find((c) => c.method === "PATCH")?.body ?? "{}");
    expect(sent).toMatchObject({ body: "Come at {{2}}. Thank you.", details: [NAME, TIME] });
  });

  it("takes a new detail, numbered after the ones it had", async () => {
    const { calls, drawer, words } = await editor([VISIT], { [`PATCH /v1/whatsapp/templates/${VISIT.id}`]: VISIT });
    fireEvent.change(words, { target: { value: "Hi, order  is ready at [Visit time]. Thank you." } });
    words.setSelectionRange(10, 10);
    fireEvent.click(within(drawer).getByRole("button", { name: "Another detail" }));
    fireEvent.change(within(drawer).getByLabelText("What is it?"), { target: { value: "Order number" } });
    fireEvent.change(within(drawer).getByLabelText("An example"), { target: { value: "A-1042" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Add it" }));
    await waitFor(() => expect(words.value).toContain("order [Order number] is ready"));
    fireEvent.click(send(drawer));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    const sent = JSON.parse(calls.find((c) => c.method === "PATCH")?.body ?? "{}");
    expect(sent.body).toBe("Hi, order {{3}} is ready at {{2}}. Thank you.");
    expect(sent.details).toEqual([NAME, TIME, { label: "Order number", example: "A-1042" }]);
  });

  it("keeps the payment link in a payment message, and offers it no detail nobody could fill", async () => {
    const pay: WhatsAppTemplate = {
      ...VISIT,
      origin: "whyb",
      purpose: "payment_link",
      body: "Please pay {{1}} here: {{2}} Thank you.",
      variables: [
        { label: "Amount in rupees", example: "1500" },
        { label: "Payment link", example: "https://rzp.io/l/1" },
      ],
    };
    await list([pay]);
    const edit = await screen.findByRole("button", { name: "Edit Payment link" });
    await waitFor(() => expect(edit.hasAttribute("disabled")).toBe(false));
    fireEvent.click(edit);
    const drawer = await screen.findByRole("dialog", { name: "Payment link" });
    fireEvent.change(within(drawer).getByLabelText("The message"), { target: { value: "Please pay us now. Thank you." } });
    expect(within(drawer).getByText("Put back “Payment link”. Customers need it.")).toBeTruthy();
    expect(send(drawer).disabled).toBe(true);
    expect(within(drawer).queryByRole("button", { name: "Another detail" })).toBeNull();
  });

  it("keeps what was typed when Meta refuses it, with Meta's reason", async () => {
    const { drawer, words } = await editor([VISIT], {
      [`PATCH /v1/whatsapp/templates/${VISIT.id}`]: problem(422, {
        title: "We cannot do that",
        detail: "Meta did not take this change. Your old words are still in use. Meta says: Too many emoji.",
      }),
    });
    fireEvent.change(words, { target: { value: words.value.replace("Hi", "Hello") } });
    fireEvent.click(send(drawer));
    expect(await within(drawer).findByText(/Too many emoji/)).toBeTruthy();
    expect(words.value).toContain("Hello [Customer's name]");
  });

  it("tidies, fixes or writes the whole message, and changes nothing until the owner takes it", async () => {
    let state = "writing";
    const { calls, drawer, words } = await editor([VISIT], {
      "POST /v1/whatsapp/wording": () => {
        state = "writing";
        return { id: "w1", state: "writing" };
      },
      [`/v1/whatsapp/accounts/${ACCOUNT.id}/wording/w1`]: () => {
        const ready = state === "ready";
        state = "ready";
        return {
          id: "w1",
          state: ready ? "ready" : "writing",
          title: ready ? "Visit fixed" : null,
          message: ready ? "Hello [Customer's name], your visit is at [Visit time]. See you!" : null,
          footer: null,
          check: ready ? ["Check the visit time."] : [],
          failure: null,
        };
      },
    });
    const names = () => within(drawer).getAllByRole("button").map((b) => b.textContent);
    expect(names()).toEqual(expect.arrayContaining(["Tidy it up", "Write a new one"]));
    expect(names()).not.toContain("Fix it");
    fireEvent.change(words, { target: { value: "Hi {1} your visit is fixed" } });
    expect(names()).toEqual(expect.arrayContaining(["Fix it", "Write a new one"]));
    const wish = within(drawer).getByLabelText("Ask AI");
    fireEvent.change(wish, { target: { value: "Say parking is free" } });
    // Enter asks AI. It never sends the message to Meta.
    fireEvent.keyDown(wish, { key: "Enter" });
    const take = await within(drawer).findByRole("button", { name: "Use this" }, { timeout: 4000 });
    expect(within(drawer).getByText("Check the visit time.")).toBeTruthy();
    const asked = JSON.parse(calls.find((c) => c.path === "/v1/whatsapp/wording")?.body ?? "{}");
    expect(asked).toMatchObject({
      ask: "fix",
      wish: "Say parking is free",
      language: "en",
      category: "UTILITY",
      keep: [],
      offer: ["Customer's name", "Visit time"],
    });
    expect(asked.problem).toContain("curly brackets");
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    expect(words.value).toBe("Hi {1} your visit is fixed");
    fireEvent.click(take);
    expect(words.value).toBe("Hello [Customer's name], your visit is at [Visit time]. See you!");
    expect(send(drawer).disabled).toBe(false);
    expect(names()).toContain("Tidy it up");
  });

  it("says why Meta refused it and can bring back the words it approved", async () => {
    const refused: WhatsAppTemplate = {
      ...VISIT,
      status: "rejected",
      rejection_code: "PROMOTIONAL",
      previous: { header: null, body: "Hello {{1}}, see you at {{2}}. Bye.", footer: null, button: null, variables: [] },
    };
    const { drawer, words } = await editor([refused]);
    expect(within(drawer).getByText(/Meta read it as an advert/)).toBeTruthy();
    expect(within(drawer).getByRole("button", { name: "Fix it" })).toBeTruthy();
    fireEvent.click(within(drawer).getByRole("button", { name: "Bring back the approved words" }));
    expect(words.value).toBe("Hello [Customer's name], see you at [Visit time]. Bye.");
    expect(send(drawer).disabled).toBe(false);
  });

  it.each([
    [{ status: "pending" }, "Meta is checking this message. Change it after that."],
    [{ status: "approved", edit_from: "2026-12-21T06:00:00Z" }, /Meta allows one change a day/],
    [{ status: "disabled" }, "Meta switched this message off. Write a new one instead."],
  ] as const)("shows the words and says why they cannot change now: %o", async (over, said) => {
    const { drawer } = await editor([{ ...VISIT, ...over }]);
    expect(within(drawer).getByText(said)).toBeTruthy();
    expect(within(drawer).queryByLabelText("The message")).toBeNull();
    expect(send(drawer).disabled).toBe(true);
  });

  it("keeps what was typed in one language while another is looked at", async () => {
    const hindi: WhatsAppTemplate = {
      ...VISIT,
      id: "0192f0aa-6666-7000-8000-000000000009",
      language: "hi",
      body: "नमस्ते {{1}}, {{2}} पर मिलते हैं। धन्यवाद।",
    };
    const { drawer, words } = await editor([VISIT, hindi]);
    fireEvent.change(words, { target: { value: words.value.replace("Hi", "Hello") } });
    const language = within(drawer).getByLabelText("Language");
    fireEvent.change(language, { target: { value: hindi.id } });
    expect((within(drawer).getByLabelText("The message") as HTMLTextAreaElement).value).toContain("नमस्ते");
    fireEvent.change(language, { target: { value: VISIT.id } });
    expect((within(drawer).getByLabelText("The message") as HTMLTextAreaElement).value).toContain("Hello");
  });
});

describe("writing a new message", () => {
  it("builds it from words and tapped details, and sends only the details used", async () => {
    const { calls } = await list([VISIT], { "POST /v1/whatsapp/templates": VISIT });
    const add = await screen.findByRole("button", { name: "Add a message" });
    await waitFor(() => expect(add.hasAttribute("disabled")).toBe(false));
    fireEvent.click(add);
    const drawer = await screen.findByRole("dialog", { name: "New message" });
    expect(within(drawer).queryByRole("button", { name: /Write it for me/ })).toBeNull();
    fireEvent.change(within(drawer).getByLabelText("What is this message for?"), { target: { value: "Order ready!" } });
    expect(within(drawer).getByRole("button", { name: "Write it for me" })).toBeTruthy();
    const words = within(drawer).getByLabelText("The message") as HTMLTextAreaElement;
    fireEvent.change(words, { target: { value: "Order  is ready. Thank you." } });
    words.setSelectionRange(6, 6);
    fireEvent.click(within(drawer).getByRole("button", { name: "Another detail" }));
    fireEvent.change(within(drawer).getByLabelText("What is it?"), { target: { value: "Order number" } });
    fireEvent.change(within(drawer).getByLabelText("An example"), { target: { value: "A-1042" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Add it" }));
    await waitFor(() => expect(words.value).toBe("Order [Order number] is ready. Thank you."));
    fireEvent.click(send(drawer));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New message" })).toBeNull());
    const sent = calls.find((c) => c.method === "POST" && c.path === "/v1/whatsapp/templates");
    expect(JSON.parse(sent?.body ?? "{}")).toMatchObject({
      name: "order_ready",
      language: "en",
      category: "UTILITY",
      body: "Order {{1}} is ready. Thank you.",
      variables: [{ label: "Order number", example: "A-1042" }],
    });
  });

  it("can carry the two reply buttons of a Follow-up, in their order and in the owner's words", async () => {
    const { calls } = await list([VISIT], { "POST /v1/whatsapp/templates": VISIT });
    const add = await screen.findByRole("button", { name: "Add a message" });
    await waitFor(() => expect(add.hasAttribute("disabled")).toBe(false));
    fireEvent.click(add);
    const drawer = await screen.findByRole("dialog", { name: "New message" });
    expect((within(drawer).getByRole("radio", { name: "No button" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.change(within(drawer).getByLabelText("What is this message for?"), { target: { value: "Still interested" } });
    fireEvent.change(within(drawer).getByLabelText("The message"), { target: { value: "Are you still looking? Tell us." } });
    fireEvent.click(within(drawer).getByRole("radio", { name: "Two reply buttons" }));
    const first = within(drawer).getByLabelText(/^First button/);
    expect(first.getAttribute("aria-describedby")).toBeTruthy();
    expect(within(drawer).getByText("Books a call for them, as they asked.")).toBeTruthy();
    expect(within(drawer).getByText("Ends the Follow-up for them, kindly.")).toBeTruthy();
    fireEvent.change(first, { target: { value: " not now" } });
    expect(send(drawer).disabled).toBe(true);
    fireEvent.change(first, { target: { value: "Ring me" } });
    const preview = within(drawer).getByText("Your customer will read").closest("figure")!;
    expect(preview.textContent).toContain("Ring meNot now");
    fireEvent.click(send(drawer));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/v1/whatsapp/templates")).toBe(true));
    const sent = calls.find((c) => c.method === "POST" && c.path === "/v1/whatsapp/templates");
    expect(JSON.parse(sent?.body ?? "{}").button).toEqual({ kind: "replies", texts: ["Ring me", "Not now"] });
  });
});
