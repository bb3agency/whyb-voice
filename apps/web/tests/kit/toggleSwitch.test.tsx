import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { ToggleSwitch } from "@/components/ui";

/** A switch saved at once: it answers the press itself, and the server's answer settles it. */
describe("ToggleSwitch while its save runs", () => {
  const box = () => screen.getByRole("switch", { name: /Skip busy people/ }) as HTMLInputElement;

  function Saving({ send }: { send: (next: boolean) => void }) {
    const [status, setStatus] = useState<"idle" | "pending" | "success" | "error">("idle");
    const [checked, setChecked] = useState(false);
    return (
      <>
        <ToggleSwitch
          label="Skip busy people"
          hint={(on) => (on ? "On now" : "Off now")}
          checked={checked}
          status={status}
          onChange={(next) => {
            send(next);
            setStatus("pending");
          }}
        />
        <button type="button" onClick={() => setStatus("error")}>refuse</button>
        <button type="button" onClick={() => (setChecked(true), setStatus("success"))}>accept</button>
      </>
    );
  }

  it("moves when it is pressed, says so, and takes no second press", () => {
    const send = vi.fn();
    render(<Saving send={send} />);
    fireEvent.click(box());
    expect(send).toHaveBeenCalledExactlyOnceWith(true);
    expect(box().checked).toBe(true);
    expect(screen.getByText("On now")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Saving");
    fireEvent.click(box());
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "accept" }));
    expect(box().checked).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Saved");
  });

  it("goes back when the save is refused", () => {
    render(<Saving send={() => {}} />);
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "refuse" }));
    expect(box().checked).toBe(false);
    expect(screen.getByText("Off now")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("takes no press while another save holds it, and is not greyed for that", () => {
    const send = vi.fn();
    const { container, rerender } = render(<ToggleSwitch label="Skip busy people" checked={false} held onChange={send} />);
    fireEvent.click(box());
    expect(send).not.toHaveBeenCalled();
    expect(container.querySelector("[data-switch]")?.className).not.toContain("opacity-50");
    rerender(<ToggleSwitch label="Skip busy people" checked={false} disabled onChange={send} />);
    expect(container.querySelector("[data-switch]")?.className).toContain("opacity-50");
  });
});
