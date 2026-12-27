import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { TranslatedPage } from "@/lib/translatedPage";

afterEach(cleanup);

/** What Chrome's translation leaves: each text node taken out, a `<font>` with its words in its place. */
function translate(root: Element) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walk.nextNode()) texts.push(walk.currentNode as Text);
  for (const text of texts) {
    if (!text.data.trim() || text.parentElement?.closest("font")) continue;
    const outer = document.createElement("font");
    outer.innerHTML = "<font></font>";
    outer.firstElementChild!.textContent = `te:${text.data}`;
    text.replaceWith(outer);
  }
}
const settled = () => act(() => new Promise((done) => setTimeout(done, 0)));

function Page() {
  const [step, setStep] = useState(0);
  return (
    <div data-testid="page">
      <button type="button" onClick={() => setStep(step + 1)}>
        Go on
      </button>
      <p>
        {step === 1 ? <b>New</b> : null}
        {step < 2 ? "Call now" : null} <span>and</span> {step} calls
      </p>
    </div>
  );
}
const words = () => screen.getByTestId("page").querySelector("p")!.textContent!.replace(/\s+/g, " ").trim();

describe("a page the browser has translated", () => {
  it("still puts things in, takes them away and changes its figures", async () => {
    render(
      <>
        <TranslatedPage />
        <Page />
      </>,
    );
    translate(screen.getByTestId("page"));
    await settled();
    const go = screen.getByRole("button");
    fireEvent.click(go);
    await settled();
    expect(words()).toBe("Newte:Call now te:and 1te: calls");
    fireEvent.click(go);
    await settled();
    expect(words()).toBe("te:and 2te: calls");
    translate(screen.getByTestId("page"));
    await settled();
    fireEvent.click(go);
    await settled();
    expect(words()).toBe("te:and 3te: calls");
  });

  it("moves a translated part without leaving its words behind", async () => {
    function List({ order }: { order: string[] }) {
      return (
        <div data-testid="page">
          <p>
            {order.map((name) => (
              <Name key={name} name={name} />
            ))}
          </p>
        </div>
      );
    }
    const Name = ({ name }: { name: string }) => <>{name}</>;
    const { rerender } = render(<><TranslatedPage /><List order={["a", "b", "c"]} /></>);
    translate(screen.getByTestId("page"));
    await settled();
    rerender(<><TranslatedPage /><List order={["c", "a", "b"]} /></>);
    await settled();
    expect(words().replaceAll("te:", "")).toBe("cab");
  });
});
