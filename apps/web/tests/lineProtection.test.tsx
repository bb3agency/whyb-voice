import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ToastProvider } from "@/components/arc/toast";
import LineProtectionPage from "@/app/c/[slug]/settings/line-protection/page";
import StatusPage from "@/app/status/page";
import { normaliseIndianMobile } from "@/lib/api/healer";

import { expectNoA11yViolations } from "./a11y";
import { problem, renderClientPage, type Routes } from "./harness";
import { askedFor } from "./fixtures/dates";

/**
 * The client's If a line fails screen and the public status page (D-701).
 *
 * What matters: the problem is described in the server's own words; the backup phone is
 * an Indian mobile or nothing; turning a held line back on and approving a script rollback
 * each ask first; a failed status read never reads as "everything is working".
 */

const ME = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["org:read", "org:manage"],
  impersonating: false,
  organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
};

const INCIDENT = {
  id: "inc-1",
  agent_id: "agent-1",
  agent_name: "Reception",
  kind: "line_protected",
  protection: "paused",
  state: "open",
  opened_at: "2026-10-09T04:00:00Z",
  resolved_at: null,
  campaigns_paused: 0,
  requeued: 0,
  missed_calls: 0,
  must_act: false,
  can_restore: true,
  headline: "“Reception” is not taking calls properly",
  what_happened: "Most recent calls to “Reception” were cut off or went silent.",
  what_we_did: "We stopped it answering.",
  your_part: "Nothing right now.",
  call_backs: [{ call_id: "call-1", at: "2026-10-09T04:05:00Z" }],
};

const PROPOSAL = {
  id: "p-1",
  agent_id: "agent-1",
  agent_name: "Reception",
  kind: "rollback_prompt",
  status: "pending",
  title: "Go back to the previous script",
  body: "Calls started going worse soon after the script was last changed.",
  action_label: "Restore previous script",
  screen: null,
  can_apply: true,
  created_at: "2026-10-09T04:10:00Z",
  decided_at: null,
};

/** The row of past problems asks for the same list by its dates. */
const PAST = `/v1/healer/incidents?${askedFor(30)}&limit=100`;

function routes(over: Routes = {}): Routes {
  const list = (over["/v1/healer/incidents?days=30&limit=20"] ?? { open: 1, items: [INCIDENT] }) as object;
  return {
    [PAST]: { ...list, complete: true },
    "/v1/me": ME,
    "/v1/healer/incidents?days=30&limit=20": { open: 1, items: [INCIDENT] },
    "/v1/healer/fallback-phone": {
      phone_e164: null,
      updated_at: null,
      forwarding_supported: true,
    },
    "/v1/healer/proposals?days=30&limit=20": { pending: 1, items: [PROPOSAL] },
    ...over,
  };
}

/** The value in "If an agent stops, calls ring …", once this owner may change it. */
const backupPhone = () => screen.findByRole("button", { name: "Change: Backup phone" });

describe("normaliseIndianMobile", () => {
  it("accepts the ways people type an Indian mobile", () => {
    expect(normaliseIndianMobile("98765 43210")).toBe("+919876543210");
    expect(normaliseIndianMobile("+91 98765-43210")).toBe("+919876543210");
    expect(normaliseIndianMobile("919876543210")).toBe("+919876543210");
    expect(normaliseIndianMobile("+1 415 555 0100")).toBe("+14155550100");
  });

  it("reads a Telugu keyboard's digits as the same number (journey audit E10)", () => {
    const telugu = [..."9876543210"].map((d) => String.fromCodePoint(0x0c66 + Number(d))).join("");
    expect(normaliseIndianMobile(telugu)).toBe("+919876543210");
  });
});

describe("the client's line protection screen", () => {
  it("says calls ring the backup phone only while they do, with what that asks of the owner", async () => {
    const forwarded = { ...INCIDENT, protection: "forwarded", your_part: "Keep that phone with you." };
    const first = await renderClientPage(
      <LineProtectionPage />,
      routes({ "/v1/healer/incidents?days=30&limit=20": { open: 1, items: [forwarded] } }),
    );
    expect(await screen.findByText(/Calls ring your backup phone\. Keep that phone with you\./)).toBeTruthy();
    first.unmount();
    await renderClientPage(<LineProtectionPage />, routes());
    await screen.findByText(INCIDENT.headline);
    expect(document.body.textContent).not.toContain("Calls ring your backup phone");
  });

  it("shows the problem in the server's words, with the callers to ring back", async () => {
    await renderClientPage(<LineProtectionPage />, routes());
    expect(await screen.findByText(INCIDENT.headline)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^What happened/ }));
    expect(screen.getByText(INCIDENT.what_we_did)).toBeTruthy();
    expect(screen.getByText(INCIDENT.your_part)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `1 call to ring back: ${INCIDENT.headline}` }));
    expect(screen.getByRole("link", { name: /Ring back, called/ }).getAttribute("href")).toContain(
      "/c/acme/calls/call-1",
    );
  });

  it("refuses a number that is not an Indian mobile before sending it", async () => {
    const { calls } = await renderClientPage(<LineProtectionPage />, routes());
    fireEvent.click(await backupPhone());
    const input = await screen.findByLabelText("Phone number");
    fireEvent.change(input, { target: { value: "+1 415 555 0100" } });
    // Not while it is being typed: only once Save is pressed or the box is left.
    expect(screen.queryByText(/Enter an Indian mobile number/)).toBeNull();
    const save = screen.getByRole("button", { name: "Save backup phone" }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    expect(await screen.findByText(/Enter an Indian mobile number/)).toBeTruthy();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("saves a typed mobile in the one form the server accepts", async () => {
    const { calls } = await renderClientPage(
      <LineProtectionPage />,
      routes({
        "PUT /v1/healer/fallback-phone": {
          phone_e164: "+919876543210",
          updated_at: "2026-10-09T05:00:00Z",
          forwarding_supported: true,
        },
      }),
    );
    fireEvent.click(await backupPhone());
    fireEvent.change(await screen.findByLabelText("Phone number"), {
      target: { value: "98765 43210" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save backup phone" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const put = calls.find((c) => c.method === "PUT");
    expect(JSON.parse(put?.body ?? "{}")).toEqual({ phone_e164: "+919876543210" });
  });

  it("offers Save once the number differs, and Remove can be undone", async () => {
    const phone = {
      phone_e164: "+919000000010",
      updated_at: "2026-10-09T05:00:00Z",
      forwarding_supported: true,
    };
    const { calls } = await renderClientPage(
      <ToastProvider>
        <LineProtectionPage />
      </ToastProvider>,
      routes({
        "/v1/healer/fallback-phone": phone,
        "DELETE /v1/healer/fallback-phone": { ...phone, phone_e164: null },
        "PUT /v1/healer/fallback-phone": phone,
      }),
    );
    fireEvent.click(await backupPhone());
    const input = (await screen.findByLabelText("Phone number")) as HTMLInputElement;
    expect(input.value).toBe("+91 90000 00010");
    const remove = screen.getByRole("button", { name: "Remove" }) as HTMLButtonElement;
    await waitFor(() => expect(remove.disabled).toBe(false));
    expect(screen.queryByRole("button", { name: "Save backup phone" })).toBeNull();
    fireEvent.click(remove);
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(JSON.parse(calls.find((c) => c.method === "PUT")?.body ?? "{}")).toEqual({ phone_e164: "+919000000010" });
  });

  it("sets the open problem apart: the fixed ones fold, and one button is filled", async () => {
    const second = { ...INCIDENT, id: "inc-2", headline: "“Asha” is not taking calls properly" };
    const fixed = {
      ...INCIDENT, id: "inc-3", state: "resolved", can_restore: false, call_backs: [],
      resolved_at: "2026-10-09T06:00:00Z", headline: "“Ravi” had a short outage",
    };
    await renderClientPage(
      <LineProtectionPage />,
      routes({ "/v1/healer/incidents?days=30&limit=20": { open: 2, items: [INCIDENT, second, fixed] } }),
    );
    const buttons = await screen.findAllByRole("button", { name: /^Switch it back on: / });
    expect(buttons.map((button) => button.className.includes("bg-action"))).toEqual([true, false]);
    expect(screen.getByText(second.headline)).toBeTruthy();
    expect(screen.queryByText(fixed.headline)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Show: 1 problem fixed/ }));
    expect(await screen.findByText(fixed.headline)).toBeTruthy();
  });

  it("keeps an older problem with people to ring back in its own dates, where nothing above shows it", async () => {
    const old = { ...INCIDENT, id: "inc-9", state: "resolved", can_restore: false, resolved_at: "2026-10-09T06:00:00Z", headline: "“Ravi” stopped in spring" };
    await renderClientPage(<LineProtectionPage />, routes({ [PAST]: { open: 1, items: [INCIDENT, old], complete: false } }));
    fireEvent.click(await screen.findByRole("button", { name: /^Show: 1\+ problem fixed/ }));
    expect(await screen.findByText(old.headline)).toBeTruthy();
    expect(screen.getAllByText(INCIDENT.headline)).toHaveLength(1);
  });

  it("reads as a page with every part open", async () => {
    const fixed = { ...INCIDENT, id: "inc-3", state: "resolved", can_restore: false, call_backs: [], resolved_at: "2026-10-09T06:00:00Z" };
    const { container } = await renderClientPage(
      <LineProtectionPage />,
      routes({ "/v1/healer/incidents?days=30&limit=20": { open: 1, items: [INCIDENT, fixed] } }),
    );
    fireEvent.click(await backupPhone());
    for (const name of [/^What happened/, /^See it/, /^Show/]) fireEvent.click(screen.getByRole("button", { name }));
    await expectNoA11yViolations(container, "if a line fails: every part open");
  });

  it("says plainly when nothing went wrong", async () => {
    await renderClientPage(<LineProtectionPage />, routes({ "/v1/healer/incidents?days=30&limit=20": { open: 0, items: [] } }));
    expect(await screen.findByRole("heading", { name: "No problems in the last 30 days" })).toBeTruthy();
  });

  it("offers no empty backup-phone form over a read that failed", async () => {
    await renderClientPage(
      <LineProtectionPage />,
      routes({
        "/v1/healer/fallback-phone": problem(503, {
          type: "about:blank",
          title: "Service unavailable",
          status: 503,
          detail: "We could not read your backup phone.",
          retryable: true,
        }),
      }),
    );
    await screen.findByText("We could not read your backup phone.");
    expect(screen.queryByRole("button", { name: /Backup phone/ })).toBeNull();
    expect(document.body.textContent).not.toContain("try again later");
  });

  it("asks before turning a held line back on", async () => {
    const { calls } = await renderClientPage(
      <LineProtectionPage />,
      routes({
        "POST /v1/healer/incidents/inc-1/restore": { ...INCIDENT, state: "resolved", can_restore: false },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Switch it back on: / }));
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Switch it back on" }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === "/v1/healer/incidents/inc-1/restore")).toBe(true),
    );
  });

  it("does not carry a refusal into the next time the dialog opens", async () => {
    await renderClientPage(
      <LineProtectionPage />,
      routes({
        "POST /v1/healer/incidents/inc-1/restore": problem(409, {
          title: "Not now",
          detail: "That line is still failing its checks.",
        }),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Switch it back on: / }));
    fireEvent.click(screen.getByRole("button", { name: "Switch it back on" }));
    expect(await screen.findByText("That line is still failing its checks.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Switch it back on: / }));
    expect(screen.queryByText("That line is still failing its checks.")).toBeNull();
  });

  it("asks before applying a suggested script rollback", async () => {
    const { calls } = await renderClientPage(
      <LineProtectionPage />,
      routes({ "POST /v1/healer/proposals/p-1/apply": { ...PROPOSAL, status: "applied" } }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /^See it: One fix to approve/ }));
    const buttons = await screen.findAllByRole("button", { name: "Restore previous script" });
    fireEvent.click(buttons[0]);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    const confirm = await screen.findAllByRole("button", { name: "Restore previous script" });
    fireEvent.click(confirm[confirm.length - 1]);
    await waitFor(() =>
      expect(calls.some((c) => c.path === "/v1/healer/proposals/p-1/apply")).toBe(true),
    );
  });
});

describe("the public status page", () => {
  it("never reads as working when the status could not be loaded", async () => {
    await renderClientPage(
      <StatusPage />,
      { "/v1/public/status": problem(503, { title: "Service unavailable" }) },
    );
    expect(await screen.findByText(/could not load the current status/)).toBeTruthy();
    expect(screen.queryByText(/Everything is working normally/)).toBeNull();
  });

  it("names each part's state in words", async () => {
    await renderClientPage(<StatusPage />, {
      "/v1/public/status": {
        components: [
          { key: "calls", name: "Phone calls", state: "outage" },
          { key: "numbers", name: "Phone numbers", state: "operational" },
          { key: "dashboard", name: "Dashboard", state: "operational" },
          { key: "assistant", name: "Assistant", state: "operational" },
        ],
        incidents: [],
        updated_at: "2026-10-09T04:20:00Z",
      },
    });
    expect(await screen.findByText("Not working")).toBeTruthy();
    expect(screen.getByText(/Some parts of the service have problems/)).toBeTruthy();
  });
});
