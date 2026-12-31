import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import EngineSwitchPage from "@/app/admin/ops/engine/page";
import {
  ENGINE_SWITCH_QUERY_KEY,
  PAUSE_CONFIRMATION,
  RESUME_CONFIRMATION,
  SWITCH_PREVIEW_QUERY_KEY,
  switchConfirmation,
} from "@/lib/api/engineSwitch";
import { ALL_LIVE_FAMILIES, familyOf } from "@/lib/live/topics";

import { ENGINE_SWITCH, PIPECAT_READY, SWITCH_NUMBERS, SWITCH_PREVIEW } from "./engineSwitchFixture";
import { ADMIN_ME_PATH } from "@/app/admin/access";
import { problem, renderAdminPage, stillLoading } from "./harness";

/**
 * The engine switch screen (D-1097). `tests/engine_switch_test.py` owns what a switch does;
 * here: an operator is shown what a switch would leave behind before the button opens, each
 * missing thing has its own way to fix it, and each agent not moved its own Try again.
 */

const PATH = "/v1/ops/engine-switch";
const NUMBERS = {
  [ADMIN_ME_PATH]: { user_id: "op", role: "superadmin", permissions: ["platform:config", "ops:manage"] }, [`${PATH}/numbers`]: SWITCH_NUMBERS };

/** The row with this name, opened. */
async function openRow(name: string): Promise<HTMLElement> {
  const button = await screen.findByRole("button", { name });
  if (button.getAttribute("aria-expanded") === "false") fireEvent.click(button);
  const row = button.closest<HTMLElement>("[data-fold-row]");
  if (!row) throw new Error(`${name} is not a row`);
  return row;
}

describe("the engine switch screen", () => {
  it("builds the confirmations the API expects", () => {
    expect(switchConfirmation("fake")).toBe("switch_engine:fake");
    expect([PAUSE_CONFIRMATION, RESUME_CONFIRMATION]).toEqual([
      "pause_engine_switch",
      "resume_engine_switch",
    ]);
  });

  it("does not ask for the preview again because reading it was announced", () => {
    // Reading it writes the engine's voice list, which the live stream announces as `platform`.
    expect(ALL_LIVE_FAMILIES.has(familyOf([...SWITCH_PREVIEW_QUERY_KEY, "pipecat"]) ?? "")).toBe(false);
    expect(ALL_LIVE_FAMILIES.has(familyOf([...ENGINE_SWITCH_QUERY_KEY]) ?? "")).toBe(true);
  });

  it("tells an admin who may not switch it whom to ask", async () => {
    renderAdminPage(<EngineSwitchPage />, {
      [ADMIN_ME_PATH]: { user_id: "op", role: "operator", permissions: ["admin:tenants"] },
      [PATH]: problem(403, { title: "You do not have access", detail: "You do not have permission to do this." }),
    });
    expect(await screen.findByText(/permission to switch the voice engine\. Ask a super admin/)).toBeTruthy();
  });

  it("says the engine in use is down and what the other one still needs", async () => {
    renderAdminPage(<EngineSwitchPage />, { [PATH]: ENGINE_SWITCH, ...NUMBERS });
    expect(await screen.findByText(/Other engine is not answering since/)).toBeTruthy();
    const others = await openRow("Our own call loop");
    // Only the next thing to do, and the page where every step is done.
    expect(within(others).getByText(/steps done. Next: Phone carrier. Missing the Plivo token/)).toBeTruthy();
    expect(
      within(others).getByRole("link", { name: "Set up Our own call loop" }).getAttribute("href"),
    ).toBe("/admin/ops/engine/pipecat");
    expect(within(others).queryByRole("button", { name: /^Switch to/ })).toBeNull();
  });

  it("offers the other engine once it is ready", async () => {
    renderAdminPage(<EngineSwitchPage />, { [PATH]: PIPECAT_READY, ...NUMBERS });
    // The one other engine, and it is ready: it is what the calls would go to.
    const others = await openRow("Our own call loop, the backup");
    expect(others.textContent).toContain("Ready to take over");
    expect(
      within(others).getAllByRole("button", { name: "Switch to our own call loop" }),
    ).toHaveLength(1);
  });

  it("counts the clients still to move, and opens the list that says who", async () => {
    renderAdminPage(<EngineSwitchPage />, { [PATH]: ENGINE_SWITCH, ...NUMBERS });
    const left = await openRow("Numbers that would not move");
    expect(within(left).getByText("2 clients not on a new number")).toBeTruthy();
    for (const link of within(left).getAllByRole("link", { name: "Open New numbers" })) {
      expect(link.getAttribute("href")).toBe("/admin/new-numbers");
    }
  });

  it("keeps a switch that ended as a row, and opens it while agents are left behind", async () => {
    const run = ENGINE_SWITCH.run;
    if (!run) throw new Error("the fixture has no switch");
    const ended = { ...run, status: "done" as const, finished_at: "2026-12-02T10:00:00Z" };
    const { unmount } = renderAdminPage(<EngineSwitchPage />, { ...NUMBERS, [PATH]: { ...ENGINE_SWITCH, run: ended } });
    const name = await screen.findByRole("button", { name: "Last move" });
    expect(name.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Try again: Front desk" })).toBeTruthy();
    unmount();
    renderAdminPage(<EngineSwitchPage />, {
      ...NUMBERS,
      [PATH]: { ...ENGINE_SWITCH, run: { ...ended, moved: ended.total, failures: [] } },
    });
    const clean = await screen.findByRole("button", { name: "Last move" });
    expect(clean.getAttribute("aria-expanded")).toBe("false");
    expect(within(clean.closest<HTMLElement>("[data-fold-row]")!).getByRole("img", { name: "Done" })).toBeTruthy();
  });

  it("tries one agent again by its id", async () => {
    const { calls } = renderAdminPage(<EngineSwitchPage />, {
      [PATH]: ENGINE_SWITCH,
      ...NUMBERS,
      [`POST ${PATH}/retry`]: { queued: 1 },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Try again: Front desk" }));
    await waitFor(() => {
      const sent = calls.find((r) => r.method === "POST" && r.path.endsWith("/retry"));
      expect(JSON.parse(sent?.body ?? "null")).toEqual({ agent_id: ENGINE_SWITCH.run?.failures[0]?.agent_id });
    });
  });

  it("shows an agent asked for again as being tried, and waits for its answer", async () => {
    const run = ENGINE_SWITCH.run;
    if (!run) throw new Error("the fixture has no switch");
    renderAdminPage(<EngineSwitchPage />, {
      ...NUMBERS,
      [PATH]: {
        ...ENGINE_SWITCH,
        run: { ...run, failures: run.failures.map((failure) => ({ ...failure, trying: true })) },
      },
    });
    const button = await screen.findByRole("button", { name: "Try again: Front desk" });
    expect(button.getAttribute("aria-busy") ?? button.getAttribute("aria-disabled") ?? button.hasAttribute("disabled")).toBeTruthy();
  });

  it("names an agent whose new voice has another language's accent, and where to fix it", async () => {
    renderAdminPage(<EngineSwitchPage />, {
      [PATH]: PIPECAT_READY,
      ...NUMBERS,
      "/v1/ops/engine-switch/preview?to=pipecat": {
        ...SWITCH_PREVIEW,
        agents: SWITCH_PREVIEW.agents.map((agent) => ({
          ...agent,
          new_voice_language: "Telugu",
          language: "Hindi",
        })),
      },
    });
    fireEvent.click((await screen.findAllByRole("button", { name: /Switch to/ }))[0]!);
    expect(await screen.findByText("No Hindi voice is switched on for our own call loop")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Choose voices" }).getAttribute("href")).toBe(
      "/admin/ops/engine/pipecat?step=voices",
    );
  });

  it("shows what stays behind before it will switch, and asks why", async () => {
    const { calls } = renderAdminPage(<EngineSwitchPage />, {
      [PATH]: PIPECAT_READY,
      ...NUMBERS,
      [`${PATH}/preview?to=pipecat`]: SWITCH_PREVIEW,
      [`POST ${PATH}`]: { ...PIPECAT_READY, selected: "pipecat" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Go back to our own call loop" }));
    const dialog = await screen.findByRole("dialog", { name: "Switch to our own call loop" });
    expect(await within(dialog).findByText("2 clients with a number our own call loop cannot use")).toBeTruthy();
    expect(within(dialog).getByText("Kavitha becomes Meera")).toBeTruthy();
    expect(within(dialog).getByText("Free-trial test calls will stop")).toBeTruthy();
    const go = within(dialog).getByRole("button", { name: "Switch to our own call loop" });
    expect(go).toHaveProperty("disabled", true);
    expect(within(dialog).getByText("Say why.")).toBeTruthy();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Other engine is down" } });
    fireEvent.click(go);
    await waitFor(() => {
      const sent = calls.find((r) => r.method === "POST" && r.path === PATH);
      expect(JSON.parse(sent?.body ?? "null")).toEqual({ to: "pipecat", reason: "Other engine is down" });
      expect(sent?.headers["X-Confirm-Action"] ?? sent?.headers["x-confirm-action"]).toBe(
        "switch_engine:pipecat",
      );
    });
    // The button that opened it is gone, so the reader is put on the switch it started.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement?.id).toBe("engine-switch-run"),
    );
  });

  it("switches though the list of what would move did not load: an engine may be down", async () => {
    const { calls } = renderAdminPage(<EngineSwitchPage />, {
      [PATH]: PIPECAT_READY,
      ...NUMBERS,
      [`${PATH}/preview?to=pipecat`]: problem(500, { title: "Something went wrong at our end", retryable: false }),
      [`POST ${PATH}`]: { ...PIPECAT_READY, selected: "pipecat" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Go back to our own call loop" }));
    const dialog = await screen.findByRole("dialog", { name: "Switch to our own call loop" });
    expect(await within(dialog).findByText("What would move did not load.")).toBeTruthy();
    expect(within(dialog).getByText(/You can switch without it/)).toBeTruthy();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Other engine is down" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch to our own call loop" }));
    await waitFor(() => expect(calls.some((r) => r.method === "POST" && r.path === PATH)).toBe(true));
  });

  it("switches once the list has taken too long", async () => {
    renderAdminPage(<EngineSwitchPage />, {
      [PATH]: PIPECAT_READY,
      ...NUMBERS,
      [`${PATH}/preview?to=pipecat`]: stillLoading(),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Go back to our own call loop" }));
    const dialog = await screen.findByRole("dialog", { name: "Switch to our own call loop" });
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Other engine is down" } });
    const go = within(dialog).getByRole("button", { name: "Switch to our own call loop" });
    expect(go).toHaveProperty("disabled", true);
    await waitFor(() => expect(go).toHaveProperty("disabled", false), { timeout: 12_000 });
    expect(within(dialog).getByText(/Still checking/)).toBeTruthy();
  }, 20_000);

  it("keeps the reason and asks before closing after a switch was refused", async () => {
    renderAdminPage(<EngineSwitchPage />, {
      [PATH]: PIPECAT_READY,
      ...NUMBERS,
      [`${PATH}/preview?to=pipecat`]: SWITCH_PREVIEW,
      [`POST ${PATH}`]: problem(409, { title: "A switch is already running", retryable: false }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Go back to our own call loop" }));
    const dialog = await screen.findByRole("dialog", { name: "Switch to our own call loop" });
    await within(dialog).findByText("2 clients with a number our own call loop cannot use");
    const why = within(dialog).getByRole("textbox");
    fireEvent.change(why, { target: { value: "Other engine is down" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch to our own call loop" }));
    expect(await within(dialog).findByText("Nothing was switched")).toBeTruthy();
    expect(why).toHaveProperty("value", "Other engine is down");
    // Cancel is an explicit choice; Escape and the cross ask before the reason is lost.
    fireEvent.keyDown(why, { key: "Escape" });
    expect(why.isConnected).toBe(true);
    expect(screen.getByRole("dialog", { name: "Switch to our own call loop" })).toBeTruthy();
  });

  it("reads the numbers to replace again once a switch starts, since they follow the engine in use", async () => {
    const { calls } = renderAdminPage(<EngineSwitchPage />, {
      [PATH]: PIPECAT_READY,
      ...NUMBERS,
      [`${PATH}/preview?to=pipecat`]: SWITCH_PREVIEW,
      [`POST ${PATH}`]: {
        ...PIPECAT_READY,
        selected: "pipecat",
        engines: PIPECAT_READY.engines.map((e) => ({ ...e, selected: e.engine === "pipecat" })),
      },
    });
    await screen.findByRole("button", { name: "Numbers that would not move" });
    const reads = () => calls.filter((r) => r.method === "GET" && r.path === `${PATH}/numbers`).length;
    const before = reads();
    fireEvent.click(await screen.findByRole("button", { name: "Go back to our own call loop" }));
    const dialog = await screen.findByRole("dialog", { name: "Switch to our own call loop" });
    await within(dialog).findByText("2 clients with a number our own call loop cannot use");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Other engine is down" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch to our own call loop" }));
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });
});
