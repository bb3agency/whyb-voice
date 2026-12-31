import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { UseMutationResult } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { EngineHealthPanel } from "@/app/admin/ops/EngineHealthPanel";
import { TestCallForm } from "@/app/c/[slug]/campaigns/CampaignBoosters";
import { CampaignStatusPill } from "@/app/c/[slug]/campaigns/campaignStatus";
import { OutgoingStoppedNotice, PhoneServiceBanner } from "@/components/phoneService";
import { ProblemNotice } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import {
  SAVED_GOES_LIVE_LATER,
  TEST_CALLS_PAUSED,
  isSavedGoesLiveLater,
} from "@/lib/api/phoneServiceCodes";

import { expectNoA11yViolations } from "./a11y";
import { OWNER_ME } from "./fixtures/sharedReads";
import { renderAdminPage, renderClientPage } from "./harness";

/**
 * What an owner sees while the phone service is not answering, and that it all goes away
 * when it answers. The backend owns the state (`tests/engine_outage_test.py`); these assert
 * the words and the buttons, and that no provider is named on any of them.
 */

vi.mock("@/lib/api/trialCalls", async (original) => ({
  ...(await original<typeof import("@/lib/api/trialCalls")>()),
  useTestRingsFrom: () => ({ data: undefined }),
}));

const DOWN = { state: "not_answering", since: "2026-11-25T18:53:00Z", outgoing_stopped: false };
const UP = { state: "answering", since: null, outgoing_stopped: false };
const PROVIDER = /bolna|vendor|engine/i;

describe("the notice that our team paused outgoing calls", () => {
  const me = (status: string) => ({ ...OWNER_ME, organization: { ...OWNER_ME.organization, status } });

  it("says it on every page, that callers get through and that nothing is needed", async () => {
    const view = await renderClientPage(<OutgoingStoppedNotice />, {
      "/v1/me": me("active"),
      "/v1/phone-service": { ...UP, outgoing_stopped: true },
    });
    const line = await view.findByRole("button", { name: /^Outgoing calls are paused/ });
    expect(line.textContent).toContain("Callers still get through");
    fireEvent.click(line);
    expect(view.container.textContent).toContain("You do not need to do anything.");
    expect(view.container.textContent).toContain("Campaigns wait, then carry on where they stopped.");
    expect(view.container.textContent).not.toMatch(PROVIDER);
    await expectNoA11yViolations(view.container, "the paused calls notice");
  });

  it.each([
    ["calls go out", UP, "active"],
    ["the phone service is down, which says it already", { ...DOWN, outgoing_stopped: true }, "active"],
    ["the account is suspended, which says it already", { ...UP, outgoing_stopped: true }, "suspended"],
  ])("says nothing while %s", async (_why, service, status) => {
    const view = await renderClientPage(<OutgoingStoppedNotice />, { "/v1/me": me(status), "/v1/phone-service": service });
    await waitFor(() => expect(view.calls.map((c) => c.path)).toEqual(expect.arrayContaining(["/v1/me", "/v1/phone-service"])));
    await waitFor(() => expect(view.container.textContent).toBe(""));
  });
});

describe("the calls-paused banner", () => {
  it("says calls are paused in one line, with the rest when it is pressed", async () => {
    const view = await renderClientPage(<PhoneServiceBanner />, { "/v1/phone-service": DOWN });
    const status = await view.findByRole("status");
    const details = view.getByRole("button", { name: /^Calls are not connecting/ });
    expect(details.textContent).toContain("We are on it");
    // Shown only when pressed.
    const more = () => document.getElementById(details.getAttribute("aria-controls")!);
    expect(details.getAttribute("aria-expanded")).toBe("false");
    expect(more()?.hidden).toBe(true);
    expect(view.getByRole("link", { name: "See status" }).getAttribute("href")).toMatch(/\/status$/);
    fireEvent.click(details);
    expect(details.getAttribute("aria-expanded")).toBe("true");
    expect(more()?.hidden).toBe(false);
    expect(more()?.textContent).toContain("Our phone service is not answering.");
    expect(more()?.textContent).toContain("Callers may not get through to your own numbers");
    expect(more()?.textContent).toContain("Since 26 Nov");
    expect(status.textContent).not.toMatch(PROVIDER);
  });

  it("renders nothing while the phone service answers", async () => {
    const view = await renderClientPage(<PhoneServiceBanner />, { "/v1/phone-service": UP });
    await waitFor(() => expect(view.calls.some((c) => c.path === "/v1/phone-service")).toBe(true));
    expect(view.container.textContent).toBe("");
  });
});

function testForm(error: Error | null = null) {
  const call = {
    mutate: vi.fn(),
    isPending: false,
    data: undefined,
    error,
  } as unknown as UseMutationResult<
    { status: "queued" | "blocked" },
    Error,
    { number: string; numberIsMine: boolean }
  >;
  return (
    <TestCallForm
      slug="acme"
      call={call}
      saved={{ data: { numbers: ["+919000000001"] }, error: null, refetch: vi.fn() } as never}
      canWrite
    />
  );
}

describe("the test-call button", () => {
  it("is paused with its reason while the phone service is down, and presses do nothing", async () => {
    const form = testForm();
    const view = await renderClientPage(form, { "/v1/phone-service": DOWN });
    const button = await view.findByRole("button", { name: /Call me/ });
    await waitFor(() => expect(button.getAttribute("aria-disabled")).toBe("true"));
    expect(view.getByText(TEST_CALLS_PAUSED)).toBeTruthy();
    fireEvent.click(button);
    expect((form.props.call as { mutate: ReturnType<typeof vi.fn> }).mutate).not.toHaveBeenCalled();
  });

  it("is pressable while the phone service answers", async () => {
    const view = await renderClientPage(testForm(), { "/v1/phone-service": UP });
    const button = await view.findByRole("button", { name: /Call me/ });
    await waitFor(() => expect(view.calls.some((c) => c.path === "/v1/phone-service")).toBe(true));
    // A test call rings only the caller's own phone, so the box is ticked first.
    fireEvent.click(view.getByRole("checkbox", { name: /This number is my own/ }));
    expect(button.getAttribute("aria-disabled")).not.toBe("true");
    expect(view.queryByText(TEST_CALLS_PAUSED)).toBeNull();
  });

  it("shows a press the dial hold refused as the pause, not as a red failure", async () => {
    // `engine/outage.outage_hold_error`, as the API sends it.
    const refused = new ApiProblem(503, {
      type: "https://whybvoice.com/problems/engine_outage_hold",
      title: "Calls are paused for a moment",
      detail: "The phone system is not answering right now, so this call was not placed.",
      kind: "transient",
      retryable: true,
    });
    const view = await renderClientPage(testForm(refused), { "/v1/phone-service": UP });
    expect(await view.findByText(TEST_CALLS_PAUSED)).toBeTruthy();
    expect(view.queryByRole("alert")).toBeNull();
  });
});

describe("a save kept while the phone service is down", () => {
  const kept = new ApiProblem(503, {
    type: "https://whybvoice.com/problems/saved_goes_live_later",
    title: "Saved",
    detail: "It goes live when our phone service answers again, usually within minutes.",
    kind: "dependency",
    retryable: true,
  });

  it("reads as one plain line, not an error", () => {
    expect(isSavedGoesLiveLater(kept)).toBe(true);
    render(<ProblemNotice error={kept} onRetry={() => undefined} />);
    const line = screen.getByRole("status");
    expect(line.textContent).toBe(SAVED_GOES_LIVE_LATER);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

describe("a running campaign while the phone service is down", () => {
  it("waits, in words that are not the owner's pause", () => {
    render(<CampaignStatusPill status="running" phoneServiceDown />);
    expect(screen.getByText("Waiting for the phone service")).toBeTruthy();
  });

  it("an owner's pause still reads as their pause", () => {
    render(<CampaignStatusPill status="paused" pauseReason="person" phoneServiceDown />);
    expect(screen.getByText("Paused")).toBeTruthy();
  });
});

describe("the operator's engine-health panel", () => {
  it("shows since when, the run, the last error and its route", async () => {
    const view = renderAdminPage(<EngineHealthPanel />, {
      "/v1/ops/engine-health": {
        engine: "pipecat",
        held: true,
        held_since: "2026-11-25T18:53:00Z",
        hold_after_dial_failures: 2,
        run_is_outage: true,
        run_since: "2026-11-25T18:52:00Z",
        consecutive_failures: 14,
        outage_after_failures: 3,
        last_failure_at: "2026-11-25T18:57:00Z",
        last_kind: "unreachable",
        last_error: "ReadTimeout",
        last_route: "/calls",
        last_answer_at: null,
        recovered_at: null,
        window_minutes: 5,
        spike_threshold: 10,
        window_server_errors: 0,
        window_unreachable: 14,
        alarm_open_since: "2026-11-25T18:55:00Z",
      },
    });
    expect(await view.findByText(/Dials held since/)).toBeTruthy();
    expect(view.container.textContent).toContain("Failed in a row14");
    expect(view.getByText("ReadTimeout")).toBeTruthy();
    expect(view.getByText("/calls")).toBeTruthy();
    expect(view.container.textContent).toContain("Open since");
  });
});

describe("accessibility", () => {
  it("the banner, closed and open, and the paused button have no violations", async () => {
    const banner = await renderClientPage(<PhoneServiceBanner />, { "/v1/phone-service": DOWN });
    await banner.findByRole("status");
    await expectNoA11yViolations(banner.container, "phone service banner (closed)");
    fireEvent.click(banner.getByRole("button", { name: /^Calls are not connecting/ }));
    await expectNoA11yViolations(banner.container, "phone service banner (open)");
    banner.unmount();

    const form = await renderClientPage(testForm(), { "/v1/phone-service": DOWN });
    await form.findByText(TEST_CALLS_PAUSED);
    await expectNoA11yViolations(form.container, "paused test-call button");
  });
});
