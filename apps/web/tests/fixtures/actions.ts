/** What an action carries about the other agents that use the same set-up (D-1155): for a test
 * about something else, an action no other agent uses. */
export const notShared = {
  setup_id: null,
  own_settings: [],
  shared_with: [],
  every_agent: false,
  may_be_every_agent: false,
  twins: [],
  stopped: null,
};

/** The rest of an agent's actions answer, with nothing else set up for the business. */
export const noneReady = { ready: [], warn_above: 15 };
