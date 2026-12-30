import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ADMIN_ME_PATH } from "@/app/admin/access";
import MaintenancePage from "@/app/admin/ops/maintenance/page";
import { timesProblem } from "@/app/admin/ops/maintenance/windowForms";
import { formatDateShort } from "@/components/arc/ist-dates";
import { MaintenanceBanner, MaintenanceGate } from "@/components/maintenance";
import {
  maintenanceConfirmation,
  maintenanceFromProblem,
  MAINTENANCE_PROBLEM_CODE,
} from "@/lib/api/maintenance";
import { ApiProblem } from "@/lib/api/client";
import { pageMemory } from "@/lib/pageMemory";

import { problem, renderAdminPage, renderClientPage } from "./harness";

/**
 * Planned maintenance, on the two screens a person actually meets it on.
 *
 * The backend suites (`tests/maintenance_drain_test.py`,
 * `tests/maintenance_surface_test.py`) own the state machine and the refusal. What is
 * asserted HERE is what those cannot see: that the operator is shown the numbers before
 * the buttons, that the announced-start rule is explained rather than sprung, and that a
 * locked-out client meets ONE page saying what is happening — not twenty red boxes.
 */

const DRAINING = {
  id: "0199a0b0-0000-7000-8000-0000000000ff",
  reason: "Upgrading the telephony stack. Nothing is deleted.",
  starts_at: "2026-09-06T20:30:00Z",
  ends_at: "2026-09-06T21:30:00Z",
  state: "draining" as const,
  max_drain_minutes: 15,
  drain_deadline_at: "2026-09-06T20:45:00Z",
  activated_at: null,
  forced: false,
  stragglers: null,
  in_flight: {
    calls: 2,
    jobs: 3,
    tenants_unreached: 0,
    complete: true,
    measured_at: "2026-09-06T20:31:00Z",
  },
  ended_at: null,
  cancelled_at: null,
  announced: true,
};

const OPERATOR = {
  user_id: "0192f0aa-7777-7000-8000-0000000000e1",
  realm: "admin",
  role: "operator",
  permissions: ["ops:manage"],
};

/** A button once the server has said this operator may press it. */
async function mayPress(name: string) {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => expect(button).toHaveProperty("disabled", false));
  return button;
}

/**
 * The amend form lives in a drawer behind "Change window" (admin redesign, D-661): the open
 * window's state and counts lead the screen, and editing is one click away.
 */
async function openChangeWindow() {
  fireEvent.click(await mayPress("Change window"));
  await screen.findByRole("dialog", { name: "Change window" });
}

describe("the maintenance confirmations", () => {
  it("name the action and its target, and no two verbs share a string", () => {
    // Pinned as literals because `runbooks/maintenance-window.md` prints them and the API
    // refuses anything else. A reformat here has to fail a test rather than quietly leave
    // the console sending a header the server rejects.
    expect(maintenanceConfirmation("schedule_maintenance")).toBe(
      "schedule_maintenance",
    );
    expect(maintenanceConfirmation("end_maintenance", DRAINING.id)).toBe(
      `end_maintenance:${DRAINING.id}`,
    );
    const verbs = [
      "amend_maintenance",
      "cancel_maintenance",
      "end_maintenance",
    ];
    const strings = new Set(
      verbs.map((verb) => maintenanceConfirmation(verb, DRAINING.id)),
    );
    expect(strings.size).toBe(3);
  });
});

describe("the operator's screen", () => {
  it("leads with what the drain is waiting for, how old it is, and the deadline", async () => {
    // THE FOUNDER'S FAILURE MODE, ASSERTED: "an operator staring at a spinner with no
    // numbers will force it and break a live call." Both counts and the deadline have to
    // be on the screen before any button is.
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": {
        current: DRAINING,
        history: [DRAINING],
        notice_lead_hours: 24,
      },
    });
    expect(await view.findByText("What it is waiting for")).toBeTruthy();
    expect(screen.getByText("Calls still running")).toBeTruthy();
    expect(screen.getByText("Jobs still queued")).toBeTruthy();
    expect(view.container.textContent).toContain("Longest wait");
    // And the state is explained in the operator's terms, not as a status word alone.
    expect(view.container.textContent).toContain(
      "Client portals are still open",
    );
  });

  it("says a partial check is a floor rather than reporting a clean drain", async () => {
    const truncated = {
      ...DRAINING,
      in_flight: {
        calls: 0,
        jobs: 0,
        tenants_unreached: 4,
        complete: false,
        measured_at: null,
      },
    };
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": {
        current: truncated,
        history: [],
        notice_lead_hours: 24,
      },
    });
    // Two zeros on the screen must NOT read as "drained": the caveat is what stops an
    // operator concluding the platform is idle from a walk that gave up early.
    expect(
      await view.findByText("There may be more"),
    ).toBeTruthy();
    expect(view.container.textContent).toContain("4 clients");
  });

  it("keeps the straggler report of a forced activation on the screen", async () => {
    const forced = {
      ...DRAINING,
      state: "active" as const,
      activated_at: "2026-09-06T20:45:00Z",
      forced: true,
      in_flight: null,
      stragglers: {
        calls: 1,
        jobs: 9,
        tenants_unreached: 0,
        complete: true,
        measured_at: "2026-09-06T20:45:00Z",
      },
    };
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": {
        current: forced,
        history: [forced],
        notice_lead_hours: 24,
      },
    });
    expect(
      await view.findByText("What was still running when it closed"),
    ).toBeTruthy();
    expect(view.container.textContent).toContain(
      "Closed at the deadline, with work still running",
    );
  });

  it("offers END on an active window and does not offer CANCEL", async () => {
    // The server refuses `cancel` on an ACTIVE window — it has already closed the portals
    // and owes restoration work. A button rendered to fail teaches an operator to treat
    // this surface's refusals as noise, so it is not rendered.
    const active = { ...DRAINING, state: "active" as const, in_flight: null };
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": {
        current: active,
        history: [],
        notice_lead_hours: 24,
      },
    });
    expect(
      await view.findByText("End now and reopen the portals"),
    ).toBeTruthy();
    expect(screen.queryByText("Call it off")).toBeNull();
  });

  it("ends a window only after a confirmation that says what ending does", async () => {
    const active = { ...DRAINING, state: "active" as const, in_flight: null };
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": { current: active, history: [], notice_lead_hours: 24 },
      [`POST /v1/ops/maintenance/${DRAINING.id}/end`]: { ...active, state: "completed" },
    });
    fireEvent.click(await mayPress("End now and reopen the portals"));
    const dialog = await screen.findByRole("dialog");
    // The consequence is restated where the decision is made, and nothing is sent yet.
    expect(dialog.textContent).toContain("Client portals are closed");
    expect(dialog.textContent).toContain("Ending restores the portals first");
    expect(view.calls.some((call) => call.method === "POST")).toBe(false);

    fireEvent.click(
      within(dialog).getByRole("button", { name: "End now and reopen the portals" }),
    );
    await waitFor(() => {
      const sent = view.calls.find((call) => call.path.endsWith("/end"));
      expect(sent?.method).toBe("POST");
      expect(sent?.headers["X-Confirm-Action"]).toBe(`end_maintenance:${DRAINING.id}`);
    });
  });

  it("calls off a scheduled window only after a confirmation", async () => {
    const scheduled = {
      ...DRAINING,
      state: "scheduled" as const,
      in_flight: null,
      drain_deadline_at: null,
    };
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": { current: scheduled, history: [], notice_lead_hours: 24 },
      [`POST /v1/ops/maintenance/${DRAINING.id}/cancel`]: { ...scheduled, state: "cancelled" },
    });
    fireEvent.click(await mayPress("Call it off"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("The window never opens");
    expect(view.calls.some((call) => call.method === "POST")).toBe(false);

    // Backing out sends nothing.
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep the window" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(view.calls.some((call) => call.method === "POST")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Call it off" }));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Call it off" }),
    );
    await waitFor(() => {
      const sent = view.calls.find((call) => call.path.endsWith("/cancel"));
      expect(sent?.headers["X-Confirm-Action"]).toBe(`cancel_maintenance:${DRAINING.id}`);
    });
  });

  it("says when clients will be emailed about a planned window, and when they have been", async () => {
    const scheduled = {
      ...DRAINING,
      state: "scheduled" as const,
      in_flight: null,
      drain_deadline_at: null,
      starts_at: "2099-09-06T20:30:00Z",
      ends_at: "2099-09-06T21:30:00Z",
    };
    const board = (announced: boolean) => ({
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": { current: { ...scheduled, announced }, history: [], notice_lead_hours: 24 },
    });
    const waiting = renderAdminPage(<MaintenancePage />, board(false));
    const label = await waiting.findByText("Email to clients");
    expect(label.nextElementSibling?.textContent).toMatch(/^Goes 6 Sept? 2099,\s2:00\sam$/);
    expect(waiting.container.textContent).toContain("Not open yet.");
    waiting.unmount();
    const sent = renderAdminPage(<MaintenancePage />, board(true));
    expect((await sent.findByText("Email to clients")).nextElementSibling?.textContent).toBe("Sent");
  });

  it("leaves the reader at the card's heading once a window is called off", async () => {
    const scheduled = { ...DRAINING, state: "scheduled" as const, in_flight: null, drain_deadline_at: null };
    let current: typeof scheduled | null = scheduled;
    renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": () => ({ current, history: [], notice_lead_hours: 24 }),
      [`POST /v1/ops/maintenance/${DRAINING.id}/cancel`]: () => {
        current = null;
        return { ...scheduled, state: "cancelled" };
      },
    });
    fireEvent.click(await mayPress("Call it off"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Call it off" }));
    expect(await screen.findByText(/^No window is planned or open\./)).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Current window"));
  });

  it("does not invite a second window when the board could not be read", async () => {
    // A FAILED READ IS NOT "NO WINDOW". The platform has one maintenance slot; inviting a
    // schedule off a dead read is how an operator books over a window they cannot see.
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": problem(503, { title: "Unavailable" }),
    });
    expect(
      await view.findByText("The maintenance board did not load."),
    ).toBeTruthy();
    expect(screen.queryByText("Schedule it")).toBeNull();
    expect(screen.queryByRole("button", { name: "Schedule a window" })).toBeNull();
  });

  it("sends the amendment as only the fields that moved, with the bound confirmation", async () => {
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": {
        current: DRAINING,
        history: [],
        notice_lead_hours: 24,
      },
      [`/v1/ops/maintenance/${DRAINING.id}`]: {
        ...DRAINING,
        max_drain_minutes: 40,
      },
    });
    await openChangeWindow();
    const drain = screen.getByDisplayValue("15");
    fireEvent.change(drain, { target: { value: "40" } });
    // NumberField applies what was typed when the box is left.
    fireEvent.blur(drain);
    fireEvent.click(screen.getByText("Save changes"));
    await waitFor(() => {
      const patch = view.calls.find((call) => call.method === "PATCH");
      expect(patch).toBeTruthy();
      // Only the drain bound moved, so only the drain bound is sent — an amendment that
      // resent the unchanged reason would re-notify every client for nothing.
      expect(JSON.parse(patch?.body ?? "{}")).toEqual({
        max_drain_minutes: 40,
      });
      expect(patch?.headers["X-Confirm-Action"]).toBe(
        `amend_maintenance:${DRAINING.id}`,
      );
    });
  });
});

describe("what the API would refuse is said before the press", () => {
  it("holds a change whose words are too short, and says so", async () => {
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": { current: DRAINING, history: [], notice_lead_hours: 24 },
    });
    await openChangeWindow();
    const words = screen.getByLabelText(/What clients are told/) as HTMLTextAreaElement;
    expect(words.maxLength).toBe(500);
    fireEvent.change(words, { target: { value: "Upgrade" } });
    expect(await screen.findByText(/Write at least 10 characters/)).toBeTruthy();
    fireEvent.click(screen.getByText("Save changes"));
    expect(view.calls.some((call) => call.method === "PATCH")).toBe(false);
  });
});

describe("an operator who may not plan maintenance", () => {
  it("is told so, and no window is read or offered", async () => {
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: { user_id: "0192f0aa-7777-7000-8000-0000000000e1", realm: "admin", role: "operator", permissions: ["admin:tenants"] },
      "/v1/ops/maintenance": { current: null, history: [], notice_lead_hours: 24 },
    });
    expect(await view.findByText(/does not have permission to plan or change maintenance/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Schedule a window" })).toBeNull();
  });
});

describe("a new window", () => {
  it("says what is missing, and refuses an end before the start", async () => {
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": { current: null, history: [], notice_lead_hours: 24 },
    });
    fireEvent.click(await mayPress("Schedule a window"));
    expect(await screen.findByText("Choose when it opens.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Schedule it" }));
    expect(view.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("says what is wrong with the times before they are sent", () => {
    const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    expect(timesProblem(at(-10), at(60), true)).toBe("Choose an opening time still to come.");
    expect(timesProblem(at(60 * 24 * 91), at(60 * 24 * 92), true)).toBe("Open it within 90 days.");
    expect(timesProblem(at(60), at(62), true)).toBe("Give it at least 5 minutes.");
    expect(timesProblem(at(60), at(60 + 60 * 24 * 10), true)).toMatch(/^At most 24 hours/);
    expect(timesProblem(at(-60 * 30), at(60 * 23), false)).toBeNull();
    expect(timesProblem(at(60), at(120), true)).toBeNull();
    // An open window's start is behind it, and moving its end is still allowed.
    expect(timesProblem(at(-10), at(60), false)).toBeNull();
  });

  it("refuses a change that ends the window before it opens", async () => {
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": {
        current: { ...DRAINING, state: "scheduled", in_flight: null, drain_deadline_at: null },
        history: [],
        notice_lead_hours: 24,
      },
    });
    await openChangeWindow();
    fireEvent.change(screen.getByDisplayValue("03:00"), { target: { value: "01:00" } });
    expect(await screen.findByText("It must end after it opens.")).toBeTruthy();
    fireEvent.click(screen.getByText("Save changes"));
    expect(view.calls.some((call) => call.method === "PATCH")).toBe(false);
  });
});

describe("moving an announced window", () => {
  it("offers the start on a scheduled window and warns that clients hear about it", async () => {
    // THE FOUNDER'S REVERSAL, ON THE SCREEN. The first version froze the start of an
    // announced window and told the operator to cancel and re-schedule. Now it moves, and
    // the console says what that costs — a second email to everybody — rather than either
    // hiding the input or letting the operator find out afterwards.
    const scheduled = {
      ...DRAINING,
      state: "scheduled" as const,
      in_flight: null,
      drain_deadline_at: null,
      announced: true,
    };
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": {
        current: scheduled,
        history: [],
        notice_lead_hours: 24,
      },
    });
    await openChangeWindow();
    expect(
      await view.findByText("Clients have already been told about this window"),
    ).toBeTruthy();
    expect(screen.getByText("Opens at (IST)")).toBeTruthy();
  });

  it("does not offer the start on a window that has begun", async () => {
    // A draining window's start is history and the API refuses it by name. An input
    // rendered to fail teaches an operator to read this surface's refusals as noise.
    renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": {
        current: DRAINING,
        history: [],
        notice_lead_hours: 24,
      },
    });
    await openChangeWindow();
    expect(screen.queryByText("Opens at (IST)")).toBeNull();
    expect(screen.getByText("Ends at (IST)")).toBeTruthy();
  });

  it("states the CONFIGURED notice period, not a number baked into the copy", async () => {
    // The hint said "Clients are emailed 24 hours ahead" and the lead is now a dial. A
    // screen stating a rule the platform does not follow is the stale-constant defect one
    // surface closer to the person acting on it.
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": {
        current: null,
        history: [],
        notice_lead_hours: 6,
      },
    });
    // The schedule form opens in a drawer from the empty state (D-661), and a drawer is
    // portalled to <body>, so the hint is read from the document rather than the container.
    fireEvent.click(await mayPress("Schedule a window"));
    expect(await view.findByText("Schedule it")).toBeTruthy();
    expect(document.body.textContent).toContain(
      "Clients are emailed 6 hours ahead",
    );
    expect(document.body.textContent).not.toContain("24 hours ahead");
  });
});

/**
 * THE WINDOW IS THE SAME INSTANT WHOEVER SCHEDULES IT.
 *
 * This screen read and wrote its `datetime-local` fields through the BROWSER's clock —
 * two local helpers doing by hand what `ui.tsx::formatISTInput`/`istInputToInstant` were
 * written for and document at length. Everywhere else on the console had already moved
 * (`admin/ops`, commercial terms, `tests/istDateEdges.test.ts`); this one had not, and it
 * is the control that SHEDS LIVE PLATFORM TRAFFIC — an operator on a laptop still set to
 * a US zone would have read 21:30Z as "16:30" and, on saving any other field, written a
 * window eleven hours from where they thought it was.
 *
 * The zone is forced rather than assumed, for the reason `istDateEdges` gives: the whole
 * defect class is "the answer moved with the viewer", so the property has to be stated in
 * a zone where a browser-clock round trip gives a different answer.
 */
describe("the window's times are IST, whoever is looking", () => {
  const ORIGINAL_TZ = process.env.TZ;
  afterEach(() => {
    if (ORIGINAL_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = ORIGINAL_TZ;
  });

  const SCHEDULED = {
    ...DRAINING,
    state: "scheduled" as const,
    in_flight: null,
    drain_deadline_at: null,
    announced: false,
  };

  it("shows the IST wall clock on an operator whose machine is not in India", async () => {
    process.env.TZ = "America/Los_Angeles";
    renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": {
        current: SCHEDULED,
        history: [],
        notice_lead_hours: 24,
      },
    });
    await openChangeWindow();
    // 2026-09-06T20:30Z is 07 Sep 02:00 IST; the browser's own zone would say 13:30 on
    // the 6th, which is the same digits a different day begins with.
    expect(screen.getByDisplayValue("02:00")).toBeTruthy();
    expect(screen.getByDisplayValue("03:00")).toBeTruthy();
    const opens = screen.getByRole("group", { name: "Opens at (IST)" });
    expect(opens.textContent).toContain(formatDateShort("2026-09-07"));
    expect(opens.textContent).not.toContain(formatDateShort("2026-09-06"));
  });

  it("sends what the operator typed read as IST, not as their own clock", async () => {
    process.env.TZ = "America/Los_Angeles";
    const view = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/ops/maintenance": {
        current: SCHEDULED,
        history: [],
        notice_lead_hours: 24,
      },
      [`/v1/ops/maintenance/${SCHEDULED.id}`]: SCHEDULED,
    });
    await openChangeWindow();
    fireEvent.change(screen.getByDisplayValue("03:00"), {
      target: { value: "04:00" },
    });
    fireEvent.click(screen.getByText("Save changes"));
    await waitFor(() => {
      const patch = view.calls.find((call) => call.method === "PATCH");
      expect(patch).toBeTruthy();
      expect(JSON.parse(patch?.body ?? "{}")).toEqual({
        ends_at: "2026-09-06T22:30:00.000Z",
      });
    });
  });
});

describe("what a client sees", () => {
  it("warns before the window and says the phones keep ringing", async () => {
    const view = await renderClientPage(<MaintenanceBanner />, {
      "/v1/maintenance": {
        state: "scheduled",
        starts_at: "2026-09-06T20:30:00Z",
        ends_at: "2026-09-06T21:30:00Z",
        reason: "Upgrading the telephony stack.",
      },
    });
    expect(await view.findByText("Maintenance")).toBeTruthy();
    // The one sentence a shop owner most needs and an outage notice usually omits.
    expect(view.container.textContent).toContain(
      "Your phone numbers keep ringing",
    );
  });

  it("draws last visit's notice before the server answers, and drops it when it says none", async () => {
    const kept = {
      state: "scheduled",
      starts_at: new Date(Date.now() + 3_600_000).toISOString(),
      ends_at: new Date(Date.now() + 7_200_000).toISOString(),
      reason: null,
    };
    pageMemory.setItem("whyb.last.maintenance", JSON.stringify(kept));
    let answer!: (response: Response) => void;
    const view = await renderClientPage(<MaintenanceBanner />, {
      "/v1/maintenance": () => new Promise<Response>((resolve) => (answer = resolve)),
    });
    // The provider draws the page once it has restored the session; the server is still silent.
    expect(await view.findByText("Maintenance")).toBeTruthy();
    answer(new Response(JSON.stringify({ state: "none" }), { status: 200 }));
    await waitFor(() => expect(view.container.textContent).toBe(""));
    expect(pageMemory.getItem("whyb.last.maintenance")).toBeNull();
  });

  it("does not draw a kept notice of a window that is over", async () => {
    pageMemory.setItem(
      "whyb.last.maintenance",
      JSON.stringify({ state: "scheduled", starts_at: "2020-01-01T00:00:00Z", ends_at: "2020-01-01T01:00:00Z" }),
    );
    const view = await renderClientPage(<MaintenanceBanner />, {
      "/v1/maintenance": () => new Promise<Response>(() => undefined),
    });
    expect(view.container.textContent).toBe("");
    pageMemory.clear();
  });

  it("renders nothing at all on an ordinary day", async () => {
    const view = await renderClientPage(<MaintenanceBanner />, {
      "/v1/maintenance": { state: "none" },
    });
    await waitFor(() => expect(view.container.textContent).toBe(""));
  });

  it("replaces the screen with ONE page when the platform has shut", async () => {
    // The 503 IS the answer — the banner's own request is refused like everything else,
    // and the door is rendered from that refusal rather than from a second request that
    // would fail identically.
    const view = await renderClientPage(
      <MaintenanceGate>
        <p>the dashboard</p>
      </MaintenanceGate>,
      {
        "/v1/maintenance": problem(503, {
          type: `https://whybvoice.com/problems/${MAINTENANCE_PROBLEM_CODE}`,
          title: "Down for planned maintenance",
          detail: "Upgrading the telephony stack. Nothing is deleted.",
          kind: "transient",
        }),
      },
    );
    expect(
      await view.findByText("WHYB Voice is down for planned maintenance"),
    ).toBeTruthy();
    // The operator's own sentence, verbatim — not a re-worded version of it.
    expect(view.container.textContent).toContain(
      "Upgrading the telephony stack. Nothing is deleted.",
    );
    expect(view.container.textContent).toContain("resume by itself");
    // And the app behind it is GONE rather than overlaid, so nothing keeps polling into
    // a closed door.
    expect(screen.queryByText("the dashboard")).toBeNull();
  });

  it("shows the dashboard when the failure is anything else", async () => {
    // The control. A 500, a timeout, an expired session: none of those is a maintenance
    // window, and a door rendered for them would tell a client the platform is down when
    // it is one screen that failed.
    const view = await renderClientPage(
      <MaintenanceGate>
        <p>the dashboard</p>
      </MaintenanceGate>,
      { "/v1/maintenance": problem(500, { title: "Internal" }) },
    );
    expect(await view.findByText("the dashboard")).toBeTruthy();
  });
});

describe("reading a maintenance refusal", () => {
  it("takes the reason and the server's own countdown, and nothing else", () => {
    const shut = maintenanceFromProblem(
      new ApiProblem(
        503,
        {
          type: `https://whybvoice.com/problems/${MAINTENANCE_PROBLEM_CODE}`,
          detail: "Upgrading the telephony stack.",
        },
        900,
      ),
    );
    expect(shut).toEqual({
      detail: "Upgrading the telephony stack.",
      retryAfterSeconds: 900,
    });
    // A LOAD SHED IS NOT A WINDOW. Both are 503 and they mean opposite things; the code is
    // what separates them, and reading a shed as a window would tell a client an unplanned
    // spike was scheduled downtime.
    expect(
      maintenanceFromProblem(
        new ApiProblem(503, {
          type: "https://whybvoice.com/problems/service_load_shed",
          detail: "Managing a spike in load.",
        }),
      ),
    ).toBeNull();
    expect(maintenanceFromProblem(new Error("network"))).toBeNull();
  });
});
