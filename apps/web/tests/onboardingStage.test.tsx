import { render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ClientShellFallback } from "@/app/c/[slug]/ClientShellFallback";
import { OnboardingStage, StageSide } from "@/components/onboarding/stage";
import { isFirstAgentGuide } from "@/lib/firstAgentGuide";

/** Setting up on one stage (25 Dec 2026): the light, the card on it, and no console menu round it. */

let pathname = "/c/acme/agents/first";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

describe("the first agent's guide has the window to itself", () => {
  it("is the guide's own address and nothing else's", () => {
    expect(isFirstAgentGuide("/c/acme/agents/first")).toBe(true);
    expect(isFirstAgentGuide("/c/acme/agents/first/")).toBe(true);
    for (const other of ["/c/acme/agents", "/c/acme/agents/first-aid", "/c/acme/agents/0192", "/c/first/agents", null])
      expect(isFirstAgentGuide(other)).toBe(false);
  });

  it("opens as itself while the session is checked, with no menu to be taken away", () => {
    pathname = "/c/acme/agents/first";
    const guide = renderToStaticMarkup(<ClientShellFallback slug="acme" />);
    expect(guide).toContain("Your agent");
    expect(guide).toContain("Getting your agent ready…");
    expect(guide).not.toContain("Dashboard");
    pathname = "/c/acme/calls";
    expect(renderToStaticMarkup(<ClientShellFallback slug="acme" />)).toContain("Dashboard");
  });
});

describe("the card on the light", () => {
  it("is the step's own where it brings one, and the stage's where it does not", () => {
    const { rerender } = render(
      <OnboardingStage light="garden" sideLabel="Your agent" side={<p>Taking shape</p>}>
        <p>A question</p>
      </OnboardingStage>,
    );
    const light = within(screen.getByRole("complementary", { name: "Your agent" }));
    expect(light.getByText("Taking shape")).toBeTruthy();
    rerender(
      <OnboardingStage light="sea" sideLabel="Your agent">
        <StageSide>
          <p>On a call</p>
        </StageSide>
        <p>A question</p>
      </OnboardingStage>,
    );
    expect(light.getByText("On a call")).toBeTruthy();
    expect(light.queryByText("Taking shape")).toBeNull();
    expect(light.queryByText("A question")).toBeNull();
  });
});
