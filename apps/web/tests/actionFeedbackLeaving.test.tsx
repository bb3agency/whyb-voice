// @vitest-environment jsdom
/**
 * What happens to a save's message, and to keyboard focus, when the panel or the button that
 * started it is gone or greyed by the time the answer comes.
 */
import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ToastProvider } from "@/components/arc/toast";
import { useFocusTrap } from "@/lib/focusTrap";

const at = vi.hoisted(() => ({ path: "/one" }));
vi.mock("next/navigation", () => ({ usePathname: () => at.path }));

import { MainFocus } from "@/lib/mainFocus";

afterEach(cleanup);

function Panel({ onClose, answer }: { onClose: () => void; answer: Promise<unknown> }) {
  const send = useMutation({ mutationFn: () => answer });
  const feedback = useActionFeedback(send, { errorTitle: "Could not send", successToast: "Sent for approval" });
  return (
    <ActionButton status={feedback.status} onClick={() => send.mutate(undefined, { onSuccess: onClose })}>
      Send
    </ActionButton>
  );
}

function Host({ answer }: { answer: Promise<unknown> }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      {open ? <Panel answer={answer} onClose={() => setOpen(false)} /> : <p>Closed</p>}
      <button type="button" onClick={() => setOpen(false)}>
        Close
      </button>
    </>
  );
}

const page = (answer: Promise<unknown>) => (
  <QueryClientProvider client={new QueryClient()}>
    <ToastProvider>
      <Host answer={answer} />
    </ToastProvider>
  </QueryClientProvider>
);

it("announces a save whose panel closed itself on the answer, once", async () => {
  let settle = (_: unknown) => {};
  render(page(new Promise((resolve) => (settle = resolve))));
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Send" }).dataset.status).toBe("pending"));
  await act(async () => settle("ok"));
  await screen.findByText("Closed");
  expect(await screen.findAllByRole("group", { name: "Done: Sent for approval" })).toHaveLength(1);
});

it("announces a save whose panel was closed while it worked", async () => {
  let settle = (_: unknown) => {};
  render(page(new Promise((resolve) => (settle = resolve))));
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Send" }).dataset.status).toBe("pending"));
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("group", { name: /Sent for approval/ })).toBeNull();
  await act(async () => settle("ok"));
  expect(await screen.findByRole("group", { name: "Done: Sent for approval" })).toBeTruthy();
});

function Quiet({ answer, errorDisplay }: { answer: Promise<unknown>; errorDisplay: "inline" | "inline-only" }) {
  const send = useMutation({ mutationFn: () => answer });
  const feedback = useActionFeedback(send, { errorTitle: "Could not send", errorDisplay });
  return (
    <ActionButton status={feedback.status} onClick={() => feedback.run()}>
      Send
    </ActionButton>
  );
}

function QuietHost(props: { answer: Promise<unknown>; errorDisplay: "inline" | "inline-only" }) {
  const [open, setOpen] = useState(true);
  return (
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        {open ? <Quiet {...props} /> : null}
        <button type="button" onClick={() => setOpen(false)}>
          Close
        </button>
      </ToastProvider>
    </QueryClientProvider>
  );
}

it.each([
  ["inline", true, 1],
  ["inline", false, 0],
  ["inline-only", true, 0],
] as const)("a failure shown beside its button (%s, form gone: %s) is toasted %i times", async (errorDisplay, leave, times) => {
  let refuse = (_: unknown) => {};
  render(<QuietHost errorDisplay={errorDisplay} answer={new Promise((_, reject) => (refuse = reject))} />);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  if (leave) fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await act(async () => refuse(new Error("No answer")));
  await act(async () => {});
  expect(screen.queryAllByText("Could not send")).toHaveLength(times);
});

it("greys a button that holds focus without the browser taking focus from it", () => {
  const press = vi.fn();
  const { rerender } = render(<ActionButton onClick={press}>Save</ActionButton>);
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  act(() => button.focus());
  rerender(
    <ActionButton onClick={press} disabled>
      Save
    </ActionButton>,
  );
  expect(document.activeElement).toBe(button);
  expect(button.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(button);
  expect(press).not.toHaveBeenCalled();
  act(() => button.blur());
  expect(button.disabled).toBe(true);
});

function Rows({ rows }: { rows: string[] }) {
  return (
    <>
      <main id="main-content" tabIndex={-1}>
        <ul>
          {rows.map((row) => (
            <li key={row}>
              <button type="button">{row}</button>
            </li>
          ))}
        </ul>
      </main>
      <MainFocus />
    </>
  );
}

it("rests focus beside a row that left, and on the page when a page opens", async () => {
  const { rerender } = render(<Rows rows={["a", "b"]} />);
  await waitFor(() => expect(document.activeElement?.id).toBe("main-content"));
  act(() => screen.getByRole("button", { name: "a" }).focus());
  rerender(<Rows rows={["b"]} />);
  await waitFor(() => expect(document.activeElement?.tagName).toBe("UL"));
});

it("brings a box of several lines into view whole when Tab reaches it, and never under a press", () => {
  const scroll = vi.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  render(
    <main id="main-content" tabIndex={-1}>
      <textarea aria-label="Wording" />
      <button type="button">Save</button>
      <MainFocus />
    </main>,
  );
  const box = screen.getByLabelText("Wording");
  fireEvent.pointerDown(box);
  act(() => box.focus());
  expect(scroll).not.toHaveBeenCalled();
  act(() => screen.getByRole("button", { name: "Save" }).focus());
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Tab" });
  act(() => box.focus());
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

function Trap() {
  const panel = useRef<HTMLDivElement>(null);
  useFocusTrap(panel, true, () => {}, "container");
  return (
    <div ref={panel} role="dialog" aria-label="Details" tabIndex={-1}>
      <button type="button">First</button>
      <details>
        <summary>More</summary>
      </details>
    </div>
  );
}

it("keeps Tab inside a dialog whose panel holds focus and whose last control is a fold", () => {
  render(<Trap />);
  expect(document.activeElement).toBe(screen.getByRole("dialog"));
  fireEvent.keyDown(document.activeElement as Element, { key: "Tab", shiftKey: true });
  expect(document.activeElement?.tagName).toBe("SUMMARY");
  fireEvent.keyDown(document.activeElement as Element, { key: "Tab" });
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "First" }));
});

function ChoiceTrap() {
  const panel = useRef<HTMLDivElement>(null);
  useFocusTrap(panel, true, () => {});
  return (
    <div ref={panel} role="dialog" aria-label="Who decides" tabIndex={-1}>
      <button type="button">Close</button>
      <label>
        <input type="radio" name="who" defaultChecked /> You
      </label>
      <label>
        <input type="radio" name="who" /> Us
      </label>
    </div>
  );
}

it("keeps Tab inside a dialog that ends in round choices", () => {
  render(<ChoiceTrap />);
  act(() => screen.getByRole("radio", { name: "You" }).focus());
  fireEvent.keyDown(document.activeElement as Element, { key: "Tab" });
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
});
