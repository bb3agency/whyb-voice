import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StoppedNumbersRow, stoppedWords } from "@/app/c/[slug]/phone-number/StoppedNumbers";
import { SentenceList } from "@/components/callSentence";
import { ButtonGroup } from "@/components/arc/button-group";
import { ToastProvider } from "@/components/arc/toast";
import { useStopAnswering } from "@/components/calls/stopAnswering";
import type { BlockedCaller } from "@/lib/api/blockedCallers";
import { useClientRealm } from "@/lib/api/session";

import { problem, renderClientPage } from "./harness";

/** Stop answering one number, and answer it again (D-1288): the ⋯ entry of a call and of a lead, and
 *  the list on Phone numbers. */

const PATH = "/v1/blocked-callers";
const PHONE = "+919876543210";

const me = (permissions: string[]) => ({
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions,
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
});
const MAY = me(["leads:read", "leads:write"]);

const row = (over: Partial<BlockedCaller> = {}): BlockedCaller => ({
  id: "b1",
  phone_e164: PHONE,
  blocked_at: "2026-12-27T04:30:00Z",
  blocked_by: "Ravi",
  by_whyb_voice: false,
  rang: 0,
  last_rang_at: null,
  ...over,
});

function Entry({ phone, hidden }: { phone: string | null; hidden?: boolean }) {
  const { session } = useClientRealm();
  const stop = useStopAnswering(session, { phone, hidden });
  return (
    <>
      <ButtonGroup label="Actions" moreLabel="More" actions={stop.actions} />
      {stop.dialog}
    </>
  );
}

function List() {
  const { session } = useClientRealm();
  return (
    <SentenceList>
      <StoppedNumbersRow session={session} />
    </SentenceList>
  );
}

const show = (ui: React.ReactElement, routes: Record<string, unknown>) =>
  renderClientPage(<ToastProvider>{ui}</ToastProvider>, { "/v1/me": MAY, ...routes });

describe("stop answering a number", () => {
  it("says what happens before it does it, and sends the number in the body", async () => {
    const { calls } = await show(<Entry phone={PHONE} />, { [`GET ${PATH}`]: [], [`POST ${PATH}`]: row() });
    fireEvent.click(await screen.findByRole("button", { name: "Stop answering this number" }));
    const dialog = await screen.findByRole("dialog", { name: /Stop answering \+91 98765 43210/ });
    expect(within(dialog).getByText(/busy line on all your numbers/)).toBeTruthy();
    expect(within(dialog).getByText(/You can\s+still call them: your do-not-call list is separate/)).toBeTruthy();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    await act(async () => void fireEvent.click(within(dialog).getByRole("button", { name: "Stop answering" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.find((c) => c.method === "POST")?.body).toBe(JSON.stringify({ phone: PHONE }));
    expect(calls.some((c) => c.url.includes("9876543210"))).toBe(false);
  });

  it("offers Answer again for a number that is stopped", async () => {
    const { calls } = await show(<Entry phone={PHONE} />, { [`GET ${PATH}`]: [row()], [`DELETE ${PATH}/b1`]: null });
    await act(async () => void fireEvent.click(await screen.findByRole("button", { name: "Answer again" })));
    expect(screen.queryByRole("button", { name: "Stop answering this number" })).toBeNull();
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === `${PATH}/b1`)).toBe(true));
  });

  it("keeps the server's reason in the dialog when a number cannot be stopped", async () => {
    await show(<Entry phone={PHONE} />, {
      [`GET ${PATH}`]: [],
      [`POST ${PATH}`]: problem(422, { detail: "Your agent puts calls through to this number." }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Stop answering this number" }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => void fireEvent.click(within(dialog).getByRole("button", { name: "Stop answering" })));
    expect(await within(dialog).findByText(/puts calls through to this number/)).toBeTruthy();
  });

  it("cannot stop a hidden number, and holds the entry for a role that may not", async () => {
    const { unmount } = await show(<Entry phone={PHONE} hidden />, {});
    const held = await screen.findByRole("button", { name: "Stop answering this number" });
    expect((held as HTMLButtonElement).disabled).toBe(true);
    expect(held.getAttribute("title")).toMatch(/hid their number/);
    unmount();
    await show(<Entry phone={PHONE} />, { "/v1/me": me(["leads:read"]) });
    expect(((await screen.findByRole("button", { name: "Stop answering this number" })) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the numbers you stopped answering", () => {
  it("lists who stopped each, when, and how often it has rung since", async () => {
    const { calls } = await show(<List />, {
      [`GET ${PATH}`]: [row({ rang: 3, last_rang_at: "2026-12-28T04:30:00Z" })],
      [`DELETE ${PATH}/b1`]: null,
    });
    fireEvent.click(await screen.findByRole("button", { name: /See them/ }));
    expect(screen.getAllByText("+91 98765 43210").length).toBeGreaterThan(0);
    expect(screen.getByText(/Stopped by Ravi, .*\. Rang 3 times since, last /)).toBeTruthy();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /Answer again/ })));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
  });

  it("says so when there is none, and when the list did not load", async () => {
    const { unmount } = await show(<List />, {});
    expect(await screen.findByText(/None\. You can stop one from its call or its page/)).toBeTruthy();
    unmount();
    await show(<List />, { [`GET ${PATH}`]: problem(503, { detail: "Try again in a minute." }) });
    expect(await screen.findByText(/did not load/)).toBeTruthy();
    expect(screen.queryByText(/None\./)).toBeNull();
  });

  it("names WHYB Voice, a former member and a single call plainly", () => {
    expect(stoppedWords(row({ blocked_by: null, by_whyb_voice: true }))).toMatch(/^Stopped by WHYB Voice, .*Has not rung since\.$/);
    expect(stoppedWords(row({ blocked_by: null, rang: 1, last_rang_at: "2026-12-28T04:30:00Z" }))).toMatch(
      /^Stopped by someone no longer on your team, .*Rang once since, last /,
    );
  });
});
