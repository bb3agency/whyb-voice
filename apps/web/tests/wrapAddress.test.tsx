import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { WrapAddress } from "@/components/wrapAddress";

/** The text between one offered line break and the next. */
const parts = (html: HTMLElement) =>
  [...html.firstElementChild!.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent);

describe("an address that breaks only where a reader pauses", () => {
  it("offers a line break after the @ and before each dot, and keeps the text whole", () => {
    const { container } = render(<WrapAddress>owner@sri-clinic.example.com</WrapAddress>);
    expect(parts(container)).toEqual(["owner@", "sri-clinic", ".example", ".com"]);
    expect(container.textContent).toBe("owner@sri-clinic.example.com");
    // Never at the hyphen: only the offered places break.
    expect(container.firstElementChild?.className).toContain("whitespace-nowrap");
  });

  it("offers one after each slash of a web address", () => {
    const { container } = render(<WrapAddress kind="web">https://hooks.zapier.com/catch/1234567/</WrapAddress>);
    expect(parts(container)).toEqual(["https://", "hooks.zapier.com/", "catch/", "1234567/"]);
  });

  it("lets a part too long for a phone's line break anywhere", () => {
    const { container } = render(<WrapAddress>{"a".repeat(40) + "@example.com"}</WrapAddress>);
    expect(container.firstElementChild?.className).toContain("[overflow-wrap:anywhere]");
  });
});
