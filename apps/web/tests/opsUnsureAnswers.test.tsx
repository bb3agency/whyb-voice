import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ADMIN_ME_PATH } from "@/app/admin/access";
import EngineSwitchPage from "@/app/admin/ops/engine/page";
import MaintenancePage from "@/app/admin/ops/maintenance/page";
import OpsPage from "@/app/admin/ops/page";
import { Providers } from "@/app/providers";
import { ActionButton } from "@/components/arc/feedback";
import { ProblemNotice } from "@/components/ui";
import { ApiProblem, TimeoutProblem, TransportProblem } from "@/lib/api/client";
import { CARRIER_RECORDINGS_PATH } from "@/lib/api/carrierRecordings";
import { CALL_CAPACITY_PATH } from "@/lib/api/callCapacity";
import { PIPECAT_CLOUD_PATH } from "@/lib/api/pipecatCloud";

import { capacityFixture } from "./fixtures/callCapacity";
import { VENDOR_DELETIONS_PATH } from "@/lib/api/vendorDeletions";
import { WEBHOOKS_PATH } from "@/lib/api/vendorWebhooks";

import { ENGINE_SWITCH, PIPECAT_READY, SWITCH_NUMBERS, SWITCH_PREVIEW } from "./engineSwitchFixture";
import { noReply, problem, renderAdminPage, type ApiCall, type Routes } from "./harness";

/**
 * The operator's levers when an answer is lost, late, doubled or new to this build. What is on
 * screen afterwards is what the server holds, a lever is never pulled twice, and one panel that
 * meets a word it does not know takes nothing else with it.
 */

const PLATFORM = "/v1/ops/platform";
const SWITCH = "/v1/ops/engine-switch";

const SUPERADMIN = {
  user_id: "11111111-1111-4111-8111-111111111111",
  email: "asha@whybvoice.com",
  role: "superadmin",
  permissions: ["ops:manage", "platform:config", "platform:secrets", "admin:tenants", "admin:operators"],
};

function platform(over: Record<string, unknown> = {}) {
  return {
    load_shed_mode: "normal",
    outbound_halted: false,
    halt_reason: null,
    load_shed_reason: null,
    outbox_dead_letters: {
      depth: 0,
      deferred: 0,
      stalled_pending: 0,
      oldest_pending_at: null,
      stalled_after_minutes: 27,
      held_for_release: 0,
      held_for_bulk_worker: 0,
      oldest_at: null,
      by_job: [],
    },
    engine_drift: {
      live_agents: 0,
      never_checked: 0,
      out_of_sync: 0,
      in_sync: 0,
      undetermined: 0,
      oldest_drift_at: null,
      oldest_checked_at: null,
    },
    tm_registration: { status: "not_registered", tm_id: null, registered_at: null, verified_at: null, is_live: false },
    ...over,
  };
}

const opsRoutes = (over: Routes): Routes => ({
  [ADMIN_ME_PATH]: SUPERADMIN,
  [VENDOR_DELETIONS_PATH]: { waiting: [], answered: [], answered_shown_days: 90 },
  [WEBHOOKS_PATH]: { webhooks: [] },
  [CARRIER_RECORDINGS_PATH]: { as_of: "2026-12-01T06:30:00Z", connected: true, recordings: [], total: 0 },
  [PIPECAT_CLOUD_PATH]: { runs_on: "own_server" },
  [CALL_CAPACITY_PATH]: capacityFixture(),
  "/v1/ops/activity?limit=25&offset=0": { entries: [], total: 0, limit: 25, offset: 0 },
  ...over,
});

const HALT = /Halt all outgoing calls/;

async function halt(): Promise<void> {
  const opener = await screen.findByRole<HTMLButtonElement>("button", { name: HALT });
  await waitFor(() => expect(opener.disabled).toBe(false));
  fireEvent.click(opener);
  fireEvent.change(screen.getByRole("textbox", { name: /^Why/ }), { target: { value: "Too many complaints" } });
  fireEvent.change(screen.getByRole("textbox", { name: /Type HALT/ }), { target: { value: "HALT" } });
}

afterEach(() => vi.useRealTimers());

describe("the big red switch", () => {
  it("says Halted after a halt, while the page behind has not been read again", async () => {
    renderAdminPage(
      <OpsPage />,
      opsRoutes({
        // Read again after the write, it still has the old answer.
        [PLATFORM]: platform(),
        [`POST ${PLATFORM}`]: platform({ outbound_halted: true, halt_reason: "Too many complaints" }),
      }),
    );
    await halt();
    fireEvent.click(screen.getByRole("button", { name: HALT }));
    expect(await screen.findByText("Halted", { selector: "[role=status]" })).toBeTruthy();
    expect(screen.queryByText("Resumed")).toBeNull();
  });

  it("closes its form when the answer was lost and the row says it was done", async () => {
    let halted = false;
    const { calls } = renderAdminPage(
      <Providers>
        <OpsPage />
      </Providers>,
      opsRoutes({
        [PLATFORM]: () => platform({ outbound_halted: halted, halt_reason: halted ? "Too many complaints" : null }),
        [`POST ${PLATFORM}`]: () => {
          halted = true;
          return noReply();
        },
      }),
    );
    await halt();
    fireEvent.click(screen.getByRole("button", { name: HALT }));
    expect(await screen.findByText("Outgoing calls are halted for every client")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("textbox", { name: /Type HALT/ })).toBeNull());
    expect(calls.filter((call: ApiCall) => call.method === "POST")).toHaveLength(1);
  });

  it("keeps the typed reason through a read that fails, and hides the lever meanwhile", async () => {
    let up = true;
    renderAdminPage(
      <OpsPage />,
      opsRoutes({ [PLATFORM]: () => (up ? platform() : problem(503, { title: "Down", detail: "Down." })) }),
    );
    await halt();
    up = false;
    await act(async () => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await screen.findByText("We do not know whether outgoing calls are halted");
    expect(screen.queryByRole("button", { name: HALT })).toBeNull();
    up = true;
    fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]!);
    expect(await screen.findByRole("textbox", { name: /^Why/ })).toHaveProperty("value", "Too many complaints");
  });

  it("stays on the page when another panel meets a state this build does not know", async () => {
    renderAdminPage(
      <OpsPage />,
      opsRoutes({
        [PLATFORM]: platform(),
        [WEBHOOKS_PATH]: {
          webhooks: [
            { key: "razorpay", name: "Razorpay payments", purpose: "Payments", state: "half_heard", heard_known: true, last_received_at: null, missing: [], events: [], base: null, path: "/x" },
          ],
        },
      }),
    );
    expect(await screen.findByRole("button", { name: HALT })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Webhooks" }));
    expect(await screen.findByText("Half heard")).toBeTruthy();
  });
});

describe("an engine switch", () => {
  const routes = (over: Routes): Routes => ({
    [ADMIN_ME_PATH]: SUPERADMIN,
    [`${SWITCH}/numbers`]: SWITCH_NUMBERS,
    [`${SWITCH}/preview?to=pipecat`]: SWITCH_PREVIEW,
    ...over,
  });

  it("is sent once by a double-click", async () => {
    const { calls } = renderAdminPage(
      <EngineSwitchPage />,
      routes({ [SWITCH]: { ...PIPECAT_READY, run: null }, [`POST ${SWITCH}`]: { ...PIPECAT_READY, run: null } }),
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Switch to our own call loop" }))[0]!);
    const drawer = await screen.findByRole("dialog");
    fireEvent.change(within(drawer).getByRole("textbox", { name: /Why are you switching/ }), { target: { value: "Testing" } });
    const go = within(drawer).getByRole<HTMLButtonElement>("button", { name: "Switch to our own call loop" });
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    fireEvent.click(go);
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("does not offer to undo a pause whose answer was lost", async () => {
    const running = { ...ENGINE_SWITCH, run: { ...ENGINE_SWITCH.run!, status: "running" as const, failures: [] } };
    let paused = false;
    renderAdminPage(
      <Providers>
        <EngineSwitchPage />
      </Providers>,
      routes({
        [SWITCH]: () => (paused ? { ...running, run: { ...running.run, status: "paused" } } : running),
        [`POST ${SWITCH}/pause`]: () => {
          paused = true;
          return noReply();
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
    const resume = await screen.findByRole("button", { name: "Resume" });
    await waitFor(() => expect(resume.getAttribute("data-status")).toBe("idle"));
    expect(screen.queryByText(/was not (paused|resumed)/)).toBeNull();
  });

  it("shows a run in a state this build does not know", async () => {
    renderAdminPage(
      <EngineSwitchPage />,
      routes({ [SWITCH]: { ...ENGINE_SWITCH, run: { ...ENGINE_SWITCH.run, status: "rolling_back" } } }),
    );
    expect(await screen.findByText("Rolling back")).toBeTruthy();
  });
});

describe("a planned window", () => {
  const WINDOW = {
    id: "33333333-3333-4333-8333-333333333333",
    state: "scheduled",
    starts_at: "2099-01-10T18:30:00Z",
    ends_at: "2099-01-10T20:30:00Z",
    reason: "We are moving the database.",
    max_drain_minutes: 15,
    drain_deadline_at: null,
    announced: true,
    forced: false,
    in_flight: null,
    stragglers: null,
  };

  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] }));

  it("sends only what was changed here, not an end somebody else moved meanwhile", async () => {
    vi.setSystemTime(new Date("2099-01-08T06:00:00Z"));
    let ends = WINDOW.ends_at;
    const { calls } = renderAdminPage(<MaintenancePage />, {
      [ADMIN_ME_PATH]: SUPERADMIN,
      "/v1/ops/maintenance": () => ({ current: { ...WINDOW, ends_at: ends }, history: [], notice_lead_hours: 24 }),
      [`PATCH /v1/ops/maintenance/${WINDOW.id}`]: WINDOW,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change window" }));
    ends = "2099-01-10T22:30:00Z";
    vi.setSystemTime(new Date("2099-01-08T06:01:00Z"));
    await act(async () => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await screen.findByText(/11 Jan 2099, 4:00/);
    fireEvent.change(screen.getByRole("textbox", { name: /What clients are told/ }), {
      target: { value: "We are moving the database tonight." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    const sent = JSON.parse(calls.find((call) => call.method === "PATCH")?.body ?? "null") as Record<string, unknown>;
    expect(sent.reason).toBe("We are moving the database tonight.");
    expect(sent).not.toHaveProperty("ends_at");
  });
});

describe("a button whose press started nothing", () => {
  it("can be pressed again at once, as after a form that refused it", async () => {
    const press = vi.fn();
    renderAdminPage(<ActionButton onClick={press}>Send</ActionButton>, {});
    const send = screen.getByRole("button", { name: "Send" });
    fireEvent.click(send);
    await waitFor(() => expect(press).toHaveBeenCalledTimes(1));
    fireEvent.click(send);
    expect(press).toHaveBeenCalledTimes(2);
  });
});

describe("a notice under a write", () => {
  const lost = new TransportProblem(new TypeError("Failed to fetch"), { method: "POST", path: "/x", correlationId: "c1" });

  it("does not say it did not happen when nobody knows", () => {
    render(<ProblemNotice error={lost} what="Nothing was switched" />);
    expect(screen.queryByText("Nothing was switched")).toBeNull();
    expect(screen.getByText("We could not confirm that went through.")).toBeTruthy();
  });

  it("says so when the server refused it, and names a read that ran out of time", () => {
    render(<ProblemNotice error={new ApiProblem(409, { detail: "Agents are moving." })} what="Nothing was switched" />);
    expect(screen.getByText("Nothing was switched")).toBeTruthy();
    render(<ProblemNotice error={new TimeoutProblem(1000)} what="The engines did not load." onRetry={() => undefined} />);
    expect(screen.getByText("The engines did not load.")).toBeTruthy();
  });
});
