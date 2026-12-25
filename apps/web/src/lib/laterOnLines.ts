/** What follows "Saved" or "Switched on" when a line or campaign in the agent's voice has not taken
 *  the change yet: the server goes on trying it by itself (`engine_synced: false`). */
export function laterOnLines(said: string, result: { engine_synced: boolean }): string {
  return result.engine_synced === false ? `${said}. A line or campaign gets it a little later` : said;
}
