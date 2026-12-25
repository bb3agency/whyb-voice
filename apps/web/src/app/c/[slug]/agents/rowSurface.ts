"use client";

import { createContext, useContext } from "react";

import { useCopilotSurface } from "@/lib/copilot/registry";
import type { CopilotSurface } from "@/lib/copilot/types";

/** Whether the row a panel stands in is open. True everywhere else, so a panel used alone declares. */
export const RowOpen = createContext(true);

/**
 * `useCopilotSurface` for a panel of the agent's page: a folded row stays mounted, so that what was
 * typed in it is kept, and the assistant must not be told that its fields are on screen.
 */
export function useRowSurface(surface: CopilotSurface | null): void {
  useCopilotSurface(useContext(RowOpen) ? surface : null);
}
