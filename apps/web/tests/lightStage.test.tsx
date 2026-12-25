import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { LightStage, LightTray, lightInTurn } from "@/components/marketing/lightStage";
import { VoiceBubble } from "@/components/marketing/scenes/parts";
import { PageHero } from "@/components/marketing/why/pageHero";
import { LIGHT_NAMES, lightStill } from "@/lib/light/palettes";

vi.mock("next/navigation", () => ({ usePathname: () => "/solutions" }));

/** The pictures of the public pages stand on our light (D-1197). */
describe("the light under a public page's pictures", () => {
  it("opens a page on the light it names, once", () => {
    const { container } = render(<PageHero title="Six jobs" lede="One agent." scene={<p>A picture</p>} light="sunrise" />);
    const lights = container.querySelectorAll("[data-light]");
    expect(lights).toHaveLength(1);
    expect(lights[0]?.getAttribute("data-light")).toBe("sunrise");
  });

  it("draws no light where a page opens without a picture", () => {
    const { container } = render(<PageHero title="Service status" lede="All working." />);
    expect(container.querySelector("[data-light]")).toBeNull();
  });

  it("gives the agent's bubble the light it stands on", () => {
    const { container, rerender } = render(<LightTray light="festival"><VoiceBubble /></LightTray>);
    const ground = () => container.firstElementChild as HTMLElement;
    expect(ground().style.getPropertyValue("--bubble")).toContain(lightStill("festival"));
    rerender(<LightStage light="sea"><VoiceBubble /></LightStage>);
    expect((container.querySelector("[style*='--bubble']") as HTMLElement).style.getPropertyValue("--bubble")).toContain(lightStill("sea"));
  });

  it("covers its tray, so a tall one on a phone has no seam", () => {
    const { container } = render(<LightTray light="garden" part={1}>x</LightTray>);
    expect((container.firstElementChild as HTMLElement).style.backgroundSize).toContain("cover");
  });

  it("gives neighbours in a list different lights, wherever counting starts", () => {
    for (let at = -1; at < 20; at += 1) {
      expect(LIGHT_NAMES).toContain(lightInTurn(at));
      expect(lightInTurn(at)).not.toBe(lightInTurn(at + 1));
    }
  });
});
