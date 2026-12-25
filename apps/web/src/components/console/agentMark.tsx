"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";

import { agentInitial, agentSlots, preferredAgentSlot, AGENT_COLOURS } from "@/lib/agentColour";
import { lightGround, type LightName } from "@/lib/light/palettes";

/** The light of each of the eight colours (`lib/agentColour.ts`), in their order, so a mark and the
 *  agent's bar in a chart are one colour. */
const AGENT_LIGHTS = ["garden", "evening", "sunrise", "night", "rose", "sea", "festival", "plum"] as const satisfies readonly LightName[];

const SIZE = {
  /** Inside a table row. */
  sm: "size-[22px] text-[0.75rem]",
  /** In the menu. */
  md: "size-[26px] text-[0.8125rem]",
  /** A list row. */
  lg: "size-9 text-[0.9375rem]",
  /** The agent's own page. */
  xl: "size-12 text-[1.25rem]",
} as const;

type Roster = { slots: Map<string, number> } | "loading" | null;
const RosterContext = createContext<Roster>(null);

/**
 * The account's agents, so marks under it never share a colour by chance. `ids` is undefined
 * while the roster is being read (marks are grey rather than wrong for a moment) and null when
 * it could not be. Mounted by the client shell; a screen of the admin console that already
 * reads one client's agents wraps itself in it too.
 */
export function AgentRoster({ ids, children }: { ids: readonly string[] | null | undefined; children: ReactNode }) {
  const key = ids?.join(" ");
  const value = useMemo<Roster>(() => {
    if (ids === undefined) return "loading";
    if (ids === null || key === undefined) return null;
    return { slots: agentSlots(key.split(" ").filter(Boolean)) };
    // `key` stands for the list, which is a new array on every poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ids === undefined, ids === null]);
  return <RosterContext.Provider value={value}>{children}</RosterContext.Provider>;
}

/**
 * AN AGENT'S MARK: a light of its own in a square with a speech corner. Round marks are people and
 * businesses (`Avatar`); this shape is an agent and nothing else. From the ninth agent the light has
 * a white middle.
 *
 * Hidden from assistive technology and never shown alone: the name stands beside it, because
 * several of the colours look alike with red-green colour blindness and marks repeat past
 * sixteen agents. Not inside a running sentence or a native select.
 */
export function AgentMark({
  id,
  name,
  size = "sm",
  className = "",
}: {
  /** Null when the server sent no id for this agent: the mark is grey. */
  id: string | null | undefined;
  name: string | null | undefined;
  size?: keyof typeof SIZE;
  className?: string;
}) {
  const roster = useContext(RosterContext);
  const slot = !id || roster === "loading" ? null : (roster?.slots.get(id) ?? preferredAgentSlot(id));
  const shape = `inline-flex shrink-0 select-none items-center justify-center rounded-[30%] rounded-bl-[10%] ${SIZE[size]} ${className}`;
  // Not known yet: its letter on grey rather than another agent's light for a moment.
  if (slot === null)
    return (
      <span aria-hidden data-agent-slot="none" className={`${shape} bg-surface-muted font-semibold leading-none text-ink-muted`}>
        {agentInitial(name)}
      </span>
    );
  return (
    <span aria-hidden data-agent-slot={slot} className={shape} style={lightGround(AGENT_LIGHTS[slot % AGENT_COLOURS]!, "50% 50%", "150%")}>
      {slot < AGENT_COLOURS ? null : <span className="size-[38%] rounded-[30%] rounded-bl-[10%] bg-surface" />}
    </span>
  );
}

/** An agent's own colour as a CSS value, for a mark that is drawn (a chart's row). Undefined while unknown. */
export function useAgentColour(): (id: string | null | undefined) => string | undefined {
  const roster = useContext(RosterContext);
  return (id) => {
    if (!id || roster === "loading") return undefined;
    const slot = roster?.slots.get(id) ?? preferredAgentSlot(id);
    return `var(--agent-${(slot % AGENT_COLOURS) + 1})`;
  };
}

/** The mark and the name, for a table cell or a list line. */
export function AgentName({
  id,
  name,
  size = "sm",
  className = "",
}: {
  id: string | null | undefined;
  name: string;
  size?: keyof typeof SIZE;
  className?: string;
}) {
  return (
    <span className={`inline-flex min-w-0 max-w-full items-center gap-2 align-middle ${className}`}>
      <AgentMark id={id} name={name} size={size} />
      {/* `break-words`, not `anywhere`: a table column must never shrink a name to a letter a line. */}
      <span className="min-w-0 break-words">{name}</span>
    </span>
  );
}
