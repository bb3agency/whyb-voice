import { focusManager } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { messageName } from "@/app/c/[slug]/integrations/whatsapp/AccountControl";
import { CallerMessagesPanel } from "@/components/whatsapp/CallerMessages";
import { notSentWords, type CallerMessage } from "@/lib/api/callerMessages";
import { useClientRealm } from "@/lib/api/session";

import { CALLER_MESSAGES_PATH, MISSED_CALL, WHATSAPP_CONNECTED, callerMessages } from "./fixtures/whatsapp";
import { problem, renderClientPage, type Routes } from "./harness";

const OWNER = {
  user_id: "u1",
  tenant_id: "t1",
  role: "owner",
  permissions: ["org:read", "org:manage"],
  impersonating: false,
};
const KEYS = [
  { id: "0192f0aa-7777-7000-8000-000000000001", kind: "aisensy", label: "Shop" },
  { id: "0192f0aa-7777-7000-8000-000000000002", kind: "interakt", label: "Old" },
];

function Both() {
  const { session } = useClientRealm();
  return <CallerMessagesPanel session={session} />;
}

function shown(over: Partial<CallerMessage>, routes: Routes = {}) {
  return renderClientPage(<Both />, {
    "/v1/me": OWNER,
    "/v1/whatsapp": WHATSAPP_CONNECTED,
    [CALLER_MESSAGES_PATH]: callerMessages(over),
    ...routes,
  });
}
const toggle = async (name: RegExp) => (await screen.findByRole("switch", { name })) as HTMLInputElement;

describe("Messages to your callers", () => {
  it("cannot be switched on with no WhatsApp, and says it once with one button", async () => {
    await shown({});
    expect((await toggle(/Missed your call/)).disabled).toBe(true);
    expect((await toggle(/Save our number/)).disabled).toBe(true);
    const link = await screen.findByRole("link", { name: "Connect WhatsApp" });
    expect(link.getAttribute("href")).toContain("/integrations#whatsapp");
  });

  it.each([
    ["reconnect", "Your WhatsApp has to be connected again.", "Reconnect WhatsApp"],
    ["account_problem", "Your WhatsApp number cannot send yet.", "See what's wrong"],
    ["payment", "Meta could not take payment.", "Fix payment in Meta"],
  ] as const)("says once what stops the whole account: %s", async (state, words, button) => {
    await shown({ state, enabled: true });
    expect(await screen.findAllByText(words)).toHaveLength(1);
    expect(await screen.findAllByRole("link", { name: button })).toHaveLength(1);
    // Only payment is asked of Meta again, so only there can an "on" switch still send.
    await waitFor(() =>
      expect(screen.queryAllByText("On, but nothing is sent until this is fixed.")).toHaveLength(state === "payment" ? 0 : 2),
    );
  });

  it("says nothing is sent when Meta has stopped the number over payment", async () => {
    await shown({ state: "payment", enabled: true, sends: false });
    expect(await screen.findAllByText("On, but nothing is sent until this is fixed.")).toHaveLength(2);
  });

  it.each([
    ["waiting", "English callers get nothing yet. Meta is checking the English message.", null],
    ["refused", "English callers get nothing. Meta did not approve the English message.", "Fix it in Meta"],
    ["paused", "English callers get nothing for a few hours. Meta paused the English message.", null],
    ["removed", "English callers get nothing. The English message was removed at Meta.", "Send it again: Save our number"],
  ] as const)("says who gets nothing when only the English is missing: %s", async (english, words, button) => {
    await shown({ state: "ready", enabled: true, languages: ["hi"], english });
    expect((await screen.findAllByText((_, el) => el?.tagName === "SPAN" && el.children.length === 0 && el.textContent?.trim() === words)).length).toBe(2);
    expect(screen.getAllByText("Goes in Hindi.")).toHaveLength(2);
    if (button) expect((await screen.findAllByRole(english === "refused" ? "link" : "button", { name: button })).length).toBeGreaterThan(0);
  });

  it("sends a removed message again from its own button, and says when Meta did not take it", async () => {
    const path = `POST ${CALLER_MESSAGES_PATH}/missed_call/send-again`;
    let state: CallerMessage["state"] = "unsent";
    await shown({ state: "removed", enabled: true }, { [path]: () => ({ ...MISSED_CALL, enabled: true, state }) });
    const again = (await screen.findByRole("button", { name: "Send it again: Missed your call" })) as HTMLButtonElement;
    await waitFor(() => expect(again.disabled).toBe(false));
    fireEvent.click(again);
    expect(await screen.findByText("Meta did not take it. Try again in a few minutes.")).toBeTruthy();
    state = "waiting";
    fireEvent.click(screen.getByRole("button", { name: "Send it again: Missed your call" }));
    expect(await screen.findByText(/Meta is checking this message/)).toBeTruthy();
  });

  it("may be switched on while Meta checks the message, and says it waits", async () => {
    await shown({ state: "waiting", enabled: true });
    const missed = await toggle(/Missed your call/);
    await waitFor(() => expect(missed.disabled).toBe(false));
    expect(screen.getAllByText(/Meta is checking this message. Up to 24 hours. It starts by itself./)).toHaveLength(2);
  });

  it("says a paused message starts by itself, and gives the owner nothing to fix", async () => {
    await shown({ state: "paused", enabled: true, sends: false });
    expect(
      await screen.findAllByText("Meta paused this message for a few hours. It starts by itself."),
    ).toHaveLength(2);
    expect(screen.queryByText("On, but nothing is sent until this is fixed.")).toBeNull();
    expect(screen.queryByText("Meta did not approve this message.")).toBeNull();
    expect(screen.queryByRole("link", { name: "Fix it in Meta" })).toBeNull();
  });

  it("gives a refused message a way to fix it", async () => {
    await shown({ state: "refused" });
    expect(await screen.findAllByText("Meta did not approve this message.")).toHaveLength(2);
    expect((await screen.findAllByRole("link", { name: "Fix it in Meta" }))[0].getAttribute("href")).toMatch(/^https:\/\//);
  });

  it("names the languages it goes in and why the last one did not go", async () => {
    await shown({
      state: "ready",
      enabled: true,
      languages: ["en", "hi"],
      last: { at: "2026-12-19T10:40:00Z", sent: false, reason: "whatsapp_unanswered" },
    });
    expect(await screen.findAllByText((_, el) => el?.tagName === "SPAN" && /^Goes in English and Hindi\. Last one not sent, .* did not answer/.test(el.textContent ?? ""))).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Read the message Missed your call" }));
    expect(screen.getByText("This is [your business name]. We tried to call you. Thank you.")).toBeTruthy();
  });

  it("shows a refused switch under it and leaves it as it was", async () => {
    await shown(
      { state: "ready", languages: ["en"] },
      { [`PUT ${CALLER_MESSAGES_PATH}/missed_call`]: problem(409, { title: "No", detail: "Connect your WhatsApp first." }) },
    );
    const missed = await toggle(/Missed your call/);
    await waitFor(() => expect(missed.disabled).toBe(false));
    fireEvent.click(missed);
    expect(await screen.findByText("Connect your WhatsApp first.")).toBeTruthy();
    expect(missed.checked).toBe(false);
  });

  it("takes the owner through adding it at their provider, then can be switched on", async () => {
    const saved: CallerMessage = {
      ...MISSED_CALL,
      state: "ready",
      sends: true,
      languages: ["en"],
      keys: KEYS,
      provider: { kind: "interakt", credential_id: KEYS[1].id, template: "missed_x", language: "en", phone_number_id: null },
    };
    await shown(
      { state: "provider_setup", keys: KEYS },
      { [`PUT ${CALLER_MESSAGES_PATH}/missed_call/provider`]: saved },
    );
    expect((await toggle(/Missed your call/)).disabled).toBe(true);
    const how = (await screen.findAllByRole("button", { name: "Show me how" }))[0] as HTMLButtonElement;
    await waitFor(() => expect(how.disabled).toBe(false));
    fireEvent.click(how);
    const drawer = await screen.findByRole("dialog", { name: "Missed your call" });
    expect(within(drawer).getByLabelText(/Campaign name/)).toBeTruthy();
    fireEvent.change(within(drawer).getByLabelText("Send it through"), { target: { value: KEYS[1].id } });
    fireEvent.change(within(drawer).getByLabelText(/Template code name/), { target: { value: "missed_x" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "It's approved, use it" }));
    expect(await screen.findByText(/Through Interakt, in English\./)).toBeTruthy();
    expect((await toggle(/Missed your call/)).disabled).toBe(false);
  });

  it("keeps what was typed for a provider when a later read fails", async () => {
    let failing = false;
    await shown(
      {},
      {
        [CALLER_MESSAGES_PATH]: () =>
          failing
            ? problem(503, { title: "Service unavailable", detail: "Try again in a minute." })
            : callerMessages({ state: "provider_setup", keys: KEYS }),
      },
    );
    const how = (await screen.findAllByRole("button", { name: "Show me how" }))[0] as HTMLButtonElement;
    await waitFor(() => expect(how.disabled).toBe(false));
    fireEvent.click(how);
    const drawer = await screen.findByRole("dialog", { name: "Missed your call" });
    fireEvent.change(within(drawer).getByLabelText(/Campaign name/), { target: { value: "missed_x" } });
    failing = true;
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    expect(await screen.findByText(/Try again in a minute/)).toBeTruthy();
    expect((screen.getByLabelText(/Campaign name/) as HTMLInputElement).value).toBe("missed_x");
    focusManager.setFocused(undefined);
  });

  it("puts every reason in words, and never a code", () => {
    expect(notSentWords("blocked_calling_hours")).toBe("This number may not be messaged now.");
    expect(notSentWords("whatsapp_http_400")).toBe("WhatsApp did not accept it.");
    expect(notSentWords("whatsapp_payment_problem")).toBe("Meta could not take payment.");
    expect(messageName("missed_call")).toBe("Missed your call");
  });
});
