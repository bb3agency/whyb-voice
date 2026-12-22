import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { TypedConfirmation } from "@/components/typedConfirmation";

function Harness({ phrase }: { phrase: string }) {
  const [typed, setTyped] = useState("");
  return <TypedConfirmation phrase={phrase} value={typed} onChange={setTyped} />;
}

describe("typing a word to confirm", () => {
  it("starts empty, says when the word is wrong, and not while it is half typed", () => {
    render(<Harness phrase="243" />);
    const box = screen.getByLabelText("Type 243 to confirm") as HTMLInputElement;
    expect(box.placeholder).toBe("");

    fireEvent.change(box, { target: { value: "24" } });
    expect(screen.queryByText("Type 243 to go on.")).toBeNull();
    fireEvent.blur(box);
    expect(screen.getByText("Type 243 to go on.")).toBeTruthy();

    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "249" } });
    expect(screen.getByText("Type 243 to go on.")).toBeTruthy();
    expect(box.getAttribute("aria-invalid")).toBe("true");

    fireEvent.change(box, { target: { value: "243" } });
    expect(screen.queryByText("Type 243 to go on.")).toBeNull();
    expect(box.getAttribute("aria-invalid")).toBeNull();
  });
});
