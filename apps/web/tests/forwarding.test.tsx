import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ToastProvider } from "@/components/arc/toast";
import PhoneNumberPage from "@/app/c/[slug]/phone-number/page";
import ExistingNumberPage from "@/app/c/[slug]/phone-number/existing-number/page";
import { ForwardingCard } from "@/app/admin/tenants/[tenantId]/numbers/ForwardingCard";
import { CallerMessagesPanel } from "@/components/whatsapp/CallerMessages";
import { dialledForm, renderCode } from "@/lib/api/forwarding";
import { useClientRealm } from "@/lib/api/session";

import { ADMIN_FORWARDING, CODES, LINE, READY_TO_FORWARD, SETTLED_TEST, WITH_LINE } from "./fixtures/forwarding";
import { CALLER_MESSAGES_PATH, callerMessages } from "./fixtures/whatsapp";
import { problem, renderAdminPage, renderClientPage, type Routes } from "./harness";

const ME = {
  user_id: "u1",
  tenant_id: "t1",
  role: "owner",
  permissions: ["org:read", "org:manage"],
  impersonating: false,
};

function settingsRoutes(over: Routes = {}): Routes {
  return {
    "/v1/me": ME,
    "/v1/forwarding": WITH_LINE,
    "/v1/forwarding/codes": CODES,
    "/v1/forwarding/lines/l1/tests?limit=5": [SETTLED_TEST],
    // The sentence under the title counts the rented numbers on this section too.
    "/v1/campaigns/numbers": [],
    "/v1/agents": [],
    "/v1/call-lines": { call_lines: 2, in_progress: 0, max_lines: 10, on_trial: false, being_applied: false },
    [CALLER_MESSAGES_PATH]: callerMessages({ state: "ready", languages: ["en"] }),
    ...over,
  };
}

describe("dialled form of the WHYB Voice number", () => {
  it("is 0 and the ten digits, whatever the series", () => {
    expect(dialledForm("+918012345678")).toBe("08012345678");
    expect(dialledForm("+919812345678")).toBe("09812345678");
    expect(renderCode("**61*{number}**{seconds}#", "+919812345678", 25)).toBe("**61*09812345678**25#");
  });
});

/** Phone numbers, opened on its "Your existing number" section. */
function PhoneNumbersSettingsPage() {
  window.history.replaceState(null, "", "/c/acme/phone-number?section=existing");
  return <PhoneNumberPage />;
}

function SaveNumberSetting() {
  const { session } = useClientRealm();
  return <CallerMessagesPanel session={session} only="save_number" />;
}

describe("Phone numbers > Your existing number", () => {
  it("shows the line, its findings and the quiet notice", async () => {
    await renderClientPage(<PhoneNumbersSettingsPage />, settingsRoutes());
    expect(await screen.findByText("+91 98123 45678")).toBeTruthy();
    expect(screen.getByText("Rings 20 seconds first, then your agent answers")).toBeTruthy();
    // Said once each: the line's own rows, not again under the settled test.
    expect(await screen.findByText("The test call reached your agent.")).toBeTruthy();
    expect(screen.getAllByText(/Your agent sees your number, so it asks for theirs/)).toHaveLength(1);
    expect(screen.getAllByText(/Only one of two calls at once got through/)).toHaveLength(1);
    expect(screen.getByText("No calls in three days")).toBeTruthy();
    // The fix is a button, not a sentence: it jumps to the line's test.
    expect(screen.getByRole("link", { name: "Test now" }).getAttribute("href")).toMatch(/^#test-/);
  });

  it("reopens Change on the saved setting, not on an edit that was cancelled", async () => {
    await renderClientPage(<PhoneNumbersSettingsPage />, settingsRoutes());
    const change = async () => {
      const button = await screen.findByRole("button", { name: "Change" });
      await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(button);
      return screen.getByLabelText("How long your phone rings first") as HTMLSelectElement;
    };
    fireEvent.change(await change(), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect((await change()).value).toBe("20");
  });

  it("does not reopen Change or Stop using on the last attempt's refusal (Y5-02)", async () => {
    await renderClientPage(
      <PhoneNumbersSettingsPage />,
      settingsRoutes({
        "PATCH /v1/forwarding/lines/l1": problem(409, { title: "Conflict", detail: "That change was refused." }),
        "DELETE /v1/forwarding/lines/l1": problem(409, { title: "Conflict", detail: "That removal was refused." }),
      }),
    );
    const change = await screen.findByRole("button", { name: "Change" });
    await waitFor(() => expect((change as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(change);
    // Nothing is changed yet, so there is nothing to save and no new code to dial.
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("How long your phone rings first"), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("That change was refused.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    expect(screen.queryByText("That change was refused.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Stop using this number" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop using it" }));
    expect(await screen.findByText("That removal was refused.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop using this number" }));
    await screen.findByRole("button", { name: "Stop using it" });
    expect(screen.queryByText("That removal was refused.")).toBeNull();
  });

  it("gives the codes that switch forwarding off before the number goes, and says it went", async () => {
    let gone = false;
    await renderClientPage(
      <ToastProvider>
        <PhoneNumbersSettingsPage />
      </ToastProvider>,
      settingsRoutes({
        "/v1/forwarding": () => (gone ? { ...WITH_LINE, lines: [] } : WITH_LINE),
        "DELETE /v1/forwarding/lines/l1": () => {
          gone = true;
          return new Response(null, { status: 204 });
        },
      }),
    );
    const stop = await screen.findByRole("button", { name: "Stop using this number" });
    await waitFor(() => expect((stop as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(stop);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("##61#")).toBeTruthy();
    expect(within(dialog).getByText("##67#")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Stop using it" }));
    expect(await screen.findByText("+91 98123 45678 removed")).toBeTruthy();
    expect(await screen.findByText("No existing number set up.")).toBeTruthy();
  });

  it("opens the new codes after a change, which is nothing until they are dialled", async () => {
    let line: typeof LINE | Record<string, unknown> = LINE;
    await renderClientPage(
      <PhoneNumbersSettingsPage />,
      settingsRoutes({
        "/v1/forwarding": () => ({ ...WITH_LINE, lines: [line] }),
        "PATCH /v1/forwarding/lines/l1": () => (line = { ...LINE, mode: "all_calls", ring_seconds: 0, status: "untested" }),
      }),
    );
    const change = await screen.findByRole("button", { name: "Change" });
    await waitFor(() => expect((change as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(change);
    fireEvent.click(screen.getByRole("radio", { name: /Your agent answers every call/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const said = await screen.findByText("Dial the new codes, then test again");
    expect(said.closest("details")?.open).toBe(true);
    // The test of the old set-up says nothing about the new one.
    await waitFor(() => expect(screen.queryByText("The test call reached your agent.")).toBeNull());
  });

  it("fills the WHYB Voice number and ring time into the codes, with no tel: links", async () => {
    const { container } = await renderClientPage(<PhoneNumbersSettingsPage />, settingsRoutes());
    expect(await screen.findByText("**61*08012345678**20#")).toBeTruthy();
    expect(screen.getByText("**67*08012345678#")).toBeTruthy();
    expect(screen.getByText("**62*08012345678#")).toBeTruthy();
    // The all-calls code is not part of the set-once guide.
    expect(screen.queryByText("**21*08012345678#")).toBeNull();
    expect(container.querySelector('a[href^="tel:"]')).toBeNull();
  });

  it("says beside the codes how to dial them and what to do when one does not work", async () => {
    await renderClientPage(<PhoneNumbersSettingsPage />, settingsRoutes());
    await screen.findByText("**61*08012345678**20#");
    expect(screen.getByText("Type each code like a phone number, then press call.")).toBeTruthy();
    expect(screen.getByText(/If a code does not work, change call forwarding in the Airtel Thanks app/)).toBeTruthy();
    // The two halves have their own sources, and each is said for what it is.
    fireEvent.click(screen.getByRole("button", { name: /Where these codes come from/ }));
    expect((await screen.findByText(/They come from/)).textContent).toBe(
      "They come from call forwarding guides, not your provider, and the ones that switch it off from your provider's own page. They stay on until you switch them off.",
    );
  });

  it("switches to the all-calls code when 0 seconds is chosen", async () => {
    const all = { ...LINE, mode: "all_calls", ring_seconds: 0 } as const;
    await renderClientPage(
      <PhoneNumbersSettingsPage />,
      settingsRoutes({ "/v1/forwarding": { ...WITH_LINE, lines: [all] } }),
    );
    expect(await screen.findByText("**21*08012345678#")).toBeTruthy();
    expect(screen.getByText("Every call goes straight to your agent")).toBeTruthy();
  });

  it("tells a Jio user to use the app and marks other codes as unconfirmed", async () => {
    const jio = { ...LINE, carrier: "jio" } as const;
    await renderClientPage(
      <PhoneNumbersSettingsPage />,
      settingsRoutes({ "/v1/forwarding": { ...WITH_LINE, lines: [jio] } }),
    );
    expect(await screen.findByText(/MyJio app: Profile/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy the number to forward to" })).toBeTruthy();
    expect(screen.getByText("Codes other sites give")).toBeTruthy();
    expect(screen.getByText("*405*08012345678")).toBeTruthy();
  });

  it("gives a Jio user who sends every call only the codes that do that", async () => {
    const jio = { ...LINE, carrier: "jio", mode: "all_calls", ring_seconds: 0 } as const;
    await renderClientPage(
      <PhoneNumbersSettingsPage />,
      settingsRoutes({ "/v1/forwarding": { ...WITH_LINE, lines: [jio] } }),
    );
    expect(await screen.findByText("**21*08012345678#")).toBeTruthy();
    expect(screen.queryByText("Jio-style codes")).toBeNull();
    expect(screen.queryByText("*405*08012345678")).toBeNull();
  });

  it("asks a landline to have its provider enable call divert", async () => {
    const landline = { ...LINE, line_kind: "landline" } as const;
    await renderClientPage(
      <PhoneNumbersSettingsPage />,
      settingsRoutes({ "/v1/forwarding": { ...WITH_LINE, lines: [landline] } }),
    );
    expect(await screen.findByText(/Ask your provider to divert calls to/)).toBeTruthy();
  });

  it("runs the test with the account confirmation", async () => {
    const { calls } = await renderClientPage(
      <PhoneNumbersSettingsPage />,
      settingsRoutes({ "POST /v1/forwarding/lines/l1/tests": { ...SETTLED_TEST, status: "ringing", outcome: null } }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Test again" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    const post = calls.find((call) => call.method === "POST");
    expect(post?.path).toBe("/v1/forwarding/lines/l1/tests");
    expect(post?.headers["x-confirm-action"] ?? post?.headers["X-Confirm-Action"]).toBe("forwarding_test:acme");
  });

  it("asks for the agent to be switched on before a test nobody would answer", async () => {
    const silent = WITH_LINE.whyb_numbers.map((number) => ({ ...number, answering: false }));
    await renderClientPage(
      <PhoneNumbersSettingsPage />,
      settingsRoutes({ "/v1/forwarding": { ...WITH_LINE, whyb_numbers: silent } }),
    );
    expect(await screen.findByText("Switch your agent on first.")).toBeTruthy();
  });

  it("offers one more number until the account has its most", async () => {
    await renderClientPage(<PhoneNumbersSettingsPage />, settingsRoutes());
    const add = await screen.findByRole("link", { name: "Add another number" });
    expect(add.getAttribute("href")).toContain("/phone-number/existing-number?add=1");
    cleanup();
    await renderClientPage(
      <PhoneNumbersSettingsPage />,
      settingsRoutes({ "/v1/forwarding": { ...WITH_LINE, max_lines: 1 } }),
    );
    expect(await screen.findByRole("button", { name: "Stop using this number" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Add another number" })).toBeNull();
  });

  it("offers a number to forward to when the old one is gone, and saves it", async () => {
    const adrift = { ...LINE, whyb_number_id: null, whyb_number_e164: null };
    const { calls } = await renderClientPage(
      <PhoneNumbersSettingsPage />,
      settingsRoutes({ "/v1/forwarding": { ...WITH_LINE, lines: [adrift] }, "PATCH /v1/forwarding/lines/l1": LINE }),
    );
    const pick = await screen.findByRole("button", { name: "Pick a number" });
    await waitFor(() => expect((pick as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(pick);
    expect((screen.getByLabelText("Forwards to") as HTMLSelectElement).value).toBe("n1");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.method === "PATCH")?.body ?? "{}")).toMatchObject({ whyb_number_id: "n1" });
    // Nothing to test, and no reason to look at the phone's own forwarding, until it has a number.
    expect(screen.queryByRole("heading", { name: "Test it" })).toBeNull();
    expect(screen.queryByText("No calls in three days")).toBeNull();
  });

  it("offers no test, and no instructions for one, while test calls are not available", async () => {
    await renderClientPage(
      <PhoneNumbersSettingsPage />,
      settingsRoutes({ "/v1/forwarding": { ...WITH_LINE, testing_available: false } }),
    );
    expect(await screen.findByText("Test calls are not available yet.")).toBeTruthy();
    expect(screen.queryByText(/Don't answer it/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Test/ })).toBeNull();
  });

  it("offers the save-our-number switch, off by default", async () => {
    await renderClientPage(<SaveNumberSetting />, settingsRoutes());
    // No business copy yet: named for a call back, never an assumed booking (G1-1).
    const toggle = await screen.findByRole("switch", { name: "Save our number" });
    expect(toggle.closest("li")?.textContent).toContain("Once, after a call-back, send Save our number");
    expect((toggle as HTMLInputElement).checked).toBe(false);
    // The other message to callers has no business on this screen.
    expect(screen.queryByRole("switch", { name: /Missed your call/ })).toBeNull();
  });
});

describe("Use your existing number (onboarding)", () => {
  it("starts with the number question and refuses a short number", async () => {
    await renderClientPage(<ExistingNumberPage />, { "/v1/me": ME, "/v1/forwarding": READY_TO_FORWARD });
    expect(await screen.findByText("Which number do your callers know?")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Your business number"), { target: { value: "12345" } });
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Enter 10 digits/);
  });

  const TWO_NUMBERS = [...READY_TO_FORWARD.whyb_numbers, { id: "n2", e164: "+918012345679", answering: true }];
  const openGuide = (query: string, forwarding: unknown, over: Routes = {}) => {
    window.history.replaceState(null, "", `/c/acme/phone-number/existing-number${query}`);
    return renderClientPage(<ExistingNumberPage />, {
      "/v1/me": ME,
      "/v1/forwarding": forwarding,
      "/v1/forwarding/codes": CODES,
      "/v1/forwarding/lines/l1/tests?limit=5": [],
      ...over,
    });
  };
  const next = () => fireEvent.click(screen.getByRole("button", { name: "Next" }));

  it("runs again for one more number, and keeps the codes on screen once it is saved", async () => {
    // The list is read again after the save, and then holds as many numbers as it may.
    let saved = false;
    const { calls } = await openGuide(
      "?add=1",
      () => ({ ...WITH_LINE, lines: saved ? [LINE, { ...LINE, id: "l2" }] : [LINE], max_lines: 2, whyb_numbers: TWO_NUMBERS }),
      {
        "POST /v1/forwarding/lines": () => {
          saved = true;
          return LINE;
        },
      },
    );
    fireEvent.change(await screen.findByLabelText("Your business number"), { target: { value: "98123 45678" } });
    next();
    // The codes differ by network, so it is asked and never assumed.
    expect((await screen.findByRole("alert")).textContent).toBe("Choose your mobile network.");
    fireEvent.change(screen.getByLabelText("Mobile network"), { target: { value: "airtel" } });
    next();
    // The ring time belongs to one of the two answers, so it waits for it.
    expect(screen.queryByLabelText("How long your phone rings first")).toBeNull();
    fireEvent.change(await screen.findByLabelText("Forwards to"), { target: { value: "n2" } });
    fireEvent.click(screen.getByRole("radio", { name: /Your phone rings first/ }));
    expect(screen.getByLabelText("How long your phone rings first")).toBeTruthy();
    next();
    expect(await screen.findByText("+91 98123 45678")).toBeTruthy();
    expect(screen.getByText("+91 80123 45679")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save and show my codes" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Tick this box to save.");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Save and show my codes" }));
    // The form is gone, so a keyboard and a screen reader carry on at the codes.
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Set it on your phone"));
    await waitFor(() => expect(calls.filter((call) => call.path === "/v1/forwarding").length).toBeGreaterThan(1));
    expect(screen.getByText("Set it on your phone")).toBeTruthy();
    expect(JSON.parse(calls.find((call) => call.method === "POST")?.body ?? "{}")).toMatchObject({ whyb_number_id: "n2", carrier: "airtel" });
  });

  it("says the number is set up, and offers one more, when opened without asking for it", async () => {
    await openGuide("", WITH_LINE);
    expect(await screen.findByText("Your existing number is set up")).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Add another number" })).toBeTruthy();
  });

  it("tells staff who can set it up instead of the steps", async () => {
    await openGuide("", READY_TO_FORWARD, { "/v1/me": { ...ME, role: "staff", permissions: ["org:read"] } });
    expect(await screen.findByText(/Only an account owner can set up your existing number/)).toBeTruthy();
    expect(screen.queryByText("Which number do your callers know?")).toBeNull();
  });

  it("sends the client to get a WHYB Voice number first", async () => {
    await renderClientPage(<ExistingNumberPage />, {
      "/v1/me": ME,
      "/v1/forwarding": { ...READY_TO_FORWARD, whyb_numbers: [] },
    });
    expect(await screen.findByText("Get your WHYB Voice number first")).toBeTruthy();
  });
});

describe("admin card", () => {
  it("shows the published number, findings and the message switch", async () => {
    renderAdminPage(<ForwardingCard tenantId="t1" />, {
      "/v1/admin/forwarding/tenants/t1?limit=5": ADMIN_FORWARDING,
    });
    const card = await screen.findByText("+91 98123 45678");
    expect(card).toBeTruthy();
    expect(screen.getByText("On · 4 sent")).toBeTruthy();
    expect(screen.getByText(/Only one of two calls/)).toBeTruthy();
  });

  it("calls the client's agent theirs, not the operator's", async () => {
    const { container } = renderAdminPage(<ForwardingCard tenantId="t1" />, {
      "/v1/admin/forwarding/tenants/t1?limit=5": ADMIN_FORWARDING,
    });
    expect(await screen.findByText(/then their agent answers|straight to their agent/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/\byour\b/i);
  });
});
