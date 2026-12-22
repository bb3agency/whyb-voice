/** The steps to real calls, in order: the go-live guide's rail and the first run's last card. */
export const GO_LIVE_STEPS = [
  { id: "verify", label: "Verify your business" },
  { id: "number", label: "Get your number" },
  { id: "switch_on", label: "Put it live" },
] as const;

export type GoLiveStepId = (typeof GO_LIVE_STEPS)[number]["id"];
