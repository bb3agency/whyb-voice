import { act, fireEvent, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PhoneBar, phoneTabActive } from "@/app/c/[slug]/PhoneBar";
import { SHELL_BAR_ATTR, useSheetFit } from "@/components/copilot/useSheetFit";
import { useAssistantPanel, useAssistantRequests } from "@/lib/copilot/launcher";

import { renderClientPage } from "./harness";

/** Pip's panel on a phone stands between the shell's bars, and the bars go on working round it. */

function bar(which: "top" | "foot", top: number, height: number): void {
  const el = document.createElement("div");
  el.setAttribute(SHELL_BAR_ATTR, which);
  el.getBoundingClientRect = () => ({ top, bottom: top + height, height, left: 0, right: 390, width: 390, x: 0, y: top, toJSON: () => ({}) });
  document.body.append(el);
}

const phone = (is: boolean) => vi.stubGlobal("matchMedia", (query: string) => ({ matches: is, media: query, addEventListener() {}, removeEventListener() {} }));

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("where the panel stands", () => {
  it("starts under the top bar and ends over the bottom one on a phone", () => {
    phone(true);
    bar("top", 40, 56);
    bar("foot", window.innerHeight - 57, 57);
    const { result } = renderHook(() => useSheetFit(true));
    expect(result.current).toMatchObject({ top: 96, bottom: 57, height: "auto" });
  });

  it("reaches the bottom where that bar is not drawn", () => {
    phone(true);
    bar("top", 0, 56);
    bar("foot", 0, 0);
    expect(renderHook(() => useSheetFit(true)).result.current).toEqual({ top: 56, bottom: 0, height: "auto" });
  });

  it("is left as it was on a wider screen", () => {
    phone(false);
    bar("top", 0, 56);
    expect(renderHook(() => useSheetFit(true)).result.current).toBeUndefined();
  });
});

/** A dock's half of the channel, without the panel itself. */
function Dock({ open, onAsk, onClose }: { open: boolean; onAsk: () => void; onClose: () => void }) {
  useAssistantPanel(open, onClose);
  useAssistantRequests(onAsk);
  return null;
}

describe("the phone bar while Pip is open", () => {
  it("lights Pip alone, and Pip, Home and More all put it away", async () => {
    const [ask, close, more] = [vi.fn(), vi.fn(), vi.fn()];
    await renderClientPage(
      <>
        <PhoneBar slug="acme" onMore={more} />
        <Dock open onAsk={ask} onClose={close} />
      </>,
      {},
    );
    const pip = screen.getByRole("button", { name: "Pip" });
    expect(pip.getAttribute("aria-expanded")).toBe("true");
    await act(async () => fireEvent.click(pip));
    await act(async () => fireEvent.click(screen.getByRole("link", { name: /Home/ })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "More: open the menu" })));
    expect(close).toHaveBeenCalledTimes(3);
    expect(more).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
  });

  it("opens Pip while it is closed", async () => {
    const ask = vi.fn();
    await renderClientPage(
      <>
        <PhoneBar slug="acme" onMore={() => {}} />
        <Dock open={false} onAsk={ask} onClose={() => {}} />
      </>,
      {},
    );
    fireEvent.click(screen.getByRole("button", { name: "Pip" }));
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe("which tab is lit", () => {
  it("lights a tab on the screens that sit under its menu entry, and none for the rest", () => {
    expect(phoneTabActive("/c/acme/callbacks", "acme", "/calls")).toBe(true);
    expect(phoneTabActive("/c/acme/follow-ups", "acme", "/leads")).toBe(true);
    expect(phoneTabActive("/c/acme/attention", "acme", "")).toBe(false);
    for (const tab of ["", "/leads", "/calls"]) expect(phoneTabActive("/c/acme/agents", "acme", tab)).toBe(false);
  });
});
