import type { ActionSetup, ActionTool } from "@/lib/api/actions";

/** What an action carries about the business's shared set-up and its other users (D-1178): for a
 * test about something else, one no other agent, campaign or line uses. */
export const notShared = {
  setup_id: null,
  own_settings: [],
  shared_with: [],
  used_in: [],
  stopped: null,
} satisfies Partial<ActionTool>;

/** The same for a shared set-up nobody uses yet. */
export const unusedSetup = {
  trigger: "during_call",
  pre_call_message: null,
  used_by: [],
  every_agent: false,
  may_be_every_agent: false,
  twins: [],
} satisfies Partial<ActionSetup>;

/** The rest of an agent's actions answer, with nothing else set up for the business. */
export const noneReady = { ready: [], warn_above: 15 };
