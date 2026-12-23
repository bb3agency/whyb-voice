import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { TurnDetectionRow } from "@/app/admin/tenants/[tenantId]/agents/[agentId]/prompt/sections/turnDetection";

import { agentTurnDetection } from "./fixtures/sharedReads";
import { renderAdminPage } from "./harness";

const PATH = "/v1/admin/tenants/t1/agents/agent-1/turn-detection";

async function opened(state: object, writes: object = {}) {
  const page = renderAdminPage(
    <TurnDetectionRow
      tenantId="t1"
      agentId="agent-1"
      write={{ allowed: true, refused: false, reason: null }}
    />,
    { [PATH]: { ...agentTurnDetection("agent-1"), ...state }, ...writes },
  );
  await act(async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Change: How this agent knows the caller has finished" }));
  });
  return page;
}

describe("turn detection for one agent", () => {
  it("offers only the ways the engine in use tells apart", async () => {
    await opened({ modes: ["timer", "ear", "timer_v2"] });
    const offered = screen.getAllByRole("radio").map((option) => option.textContent || option.getAttribute("aria-label"));
    expect(offered).toEqual(["Silence", "Ear", "Silence + check"]);
    expect(screen.getByText("This is the WHYB Voice default.")).toBeTruthy();
  });

  it("goes back to the default in one press, saves it, and says so on the row", async () => {
    const { calls } = await opened(
      { turn_detection: "timer", turn_detection_effective: "timer" },
      { [`PUT ${PATH}`]: agentTurnDetection("agent-1") },
    );
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Use the WHYB Voice default: Ear" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(JSON.parse(calls.find((call) => call.method === "PUT")!.body!)).toEqual({ turn_detection: null });
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("says the pause in force beside the mode", async () => {
    await opened({ turn_detection_effective: "timer_v2" });
    expect(screen.getByText("Silence + check, pause 0.25 seconds")).toBeTruthy();
  });
});
