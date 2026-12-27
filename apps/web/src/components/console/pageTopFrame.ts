import { createContext, useContext } from "react";

/** The places in the shell's page top that a screen fills. */
type Slots = { back: HTMLElement | null; name: HTMLElement | null; mark: HTMLElement | null; status: HTMLElement | null; summary: HTMLElement | null; actions: HTMLElement | null };
export type Frame = { on: boolean; slots: Slots; setTitle: (title: string | null, control?: boolean, back?: boolean) => void };

export const FrameContext = createContext<Frame | null>(null);

/** True where a shell already prints the page's `h1`, so a screen drawn in the page's place says its own as an `h2`. */
export function useUnderPageTop(): boolean {
  return useContext(FrameContext)?.on === true;
}
