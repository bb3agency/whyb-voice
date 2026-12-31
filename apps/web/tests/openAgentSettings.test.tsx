import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Agent } from "@/lib/api/agents";

const replace = vi.fn();
let search = new URLSearchParams("");

vi.mock("next/navigation", () => ({
  useSearchParams: () => search,
  useRouter: () => ({ replace }),
}));

const { useOpenOnlyAgentSettings } = await import("@/app/c/[slug]/agents/openSettings");

/**
 * The account call-handling page is gone (founder, 27 Oct 2026): call handling is set on each
 * agent's Settings. Old links land on the agents list, which steps straight to the agent's
 * Settings when there is only one.
 */
const agent = (id: string): Pick<Agent, "id"> => ({ id });
const plain = (path: string) => path;

describe("the agents list asked for call handling", () => {
  it("opens the only agent's Settings", () => {
    replace.mockClear();
    search = new URLSearchParams("open=call-handling");
    renderHook(() => useOpenOnlyAgentSettings([agent("agent-1")], "acme", plain));
    expect(replace).toHaveBeenCalledWith("/c/acme/agents/agent-1?section=settings");
  });

  it("keeps an operator's view-as session on the hop", () => {
    replace.mockClear();
    search = new URLSearchParams("open=call-handling&view=admin");
    renderHook(() =>
      useOpenOnlyAgentSettings([agent("agent-1")], "acme", (path) => `${path}&view=admin`),
    );
    expect(replace).toHaveBeenCalledWith("/c/acme/agents/agent-1?section=settings&view=admin");
  });

  it("stays on the list when there are several agents to choose from, or it was not asked", () => {
    replace.mockClear();
    search = new URLSearchParams("open=call-handling");
    const several = renderHook(() =>
      useOpenOnlyAgentSettings([agent("agent-1"), agent("agent-2")], "acme", plain),
    );
    // The list then says what the choice is for.
    expect(several.result.current).toBe(true);
    search = new URLSearchParams("");
    const notAsked = renderHook(() => useOpenOnlyAgentSettings([agent("agent-1")], "acme", plain));
    expect(notAsked.result.current).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });
});
