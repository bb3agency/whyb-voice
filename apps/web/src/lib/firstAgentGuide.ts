/** "Meet your agent" and nothing under it: the one screen of the console drawn without its menu and bar. */
export function isFirstAgentGuide(pathname: string | null): boolean {
  return /^\/c\/[^/]+\/agents\/first\/?$/.test(pathname ?? "");
}

/** The guide scrolls inside itself, so its `<main>` is only the room it stands in. */
export const GUIDE_MAIN_CLASS =
  "relative flex min-h-0 flex-1 flex-col overflow-y-auto break-words bg-surface outline-none";
