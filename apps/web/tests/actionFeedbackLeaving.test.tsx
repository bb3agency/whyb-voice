// @vitest-environment jsdom
/**
 * What happens to a save's message, and to keyboard focus, when the panel or the button that
 * started it is gone or greyed by the time the answer comes.
 */
import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ToastProvider, useToast } from "@/components/arc/toast";
import { useFocusTrap } from "@/lib/focusTrap";

const at = vi.hoisted(() => ({ path: "/one" }));
vi.mock("next/navigation", () => ({ usePathname: () => at.path }));

import { MAIN_CONTENT_ID } from "@/lib/mainContent";
import { MainFocus } from "@/lib/mainFocus";

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, "checkVisibility");
});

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

/** React's own answer to a focus on a part of the page it has not woken yet (`react-dom`, `dispatchEvent`). */
const asleep = (event: Event) => event.stopPropagation();

it("rests on the page that takes the place of the waiting one, though React had not woken that one", async () => {
  document.addEventListener("focusin", asleep, true);
  onTestFinished(() => document.removeEventListener("focusin", asleep, true));
  const page = (what: string) => (
    <>
      <main key={what} id="main-content" tabIndex={-1} aria-label={what} />
      <MainFocus />
    </>
  );
  const { rerender } = render(page("Loading"));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main", { name: "Loading" })));
  rerender(page("Calls"));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main", { name: "Calls" })));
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

it("rests on the list when the row that held it is hidden while its removal is on the way", async () => {
  // jsdom draws nothing: here `hidden` is what counts as out of sight, and the page is where focus may rest.
  HTMLElement.prototype.checkVisibility = function checkVisibility(this: HTMLElement) {
    return this.closest("[hidden]") === null;
  };
  render(
    <main id={MAIN_CONTENT_ID} tabIndex={-1}>
      <MainFocus />
      <ul>
        <li data-testid="row">
          <button type="button">Remove the chart</button>
        </li>
        <li>Another chart</li>
      </ul>
    </main>,
  );
  const remove = screen.getByRole("button", { name: "Remove the chart" });
  // The page takes the focus as it opens, before anybody presses anything.
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
  act(() => remove.focus());
  act(() => {
    screen.getByTestId("row").hidden = true;
    // A browser takes focus from what it hides; jsdom does not.
    remove.blur();
  });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("list")));
});

/** A list whose rows are removed after a question, as every list here removes them. */
function DeletableRows({ names }: { names: string[] }) {
  const [rows, setRows] = useState(names);
  const [asked, setAsked] = useState<string | null>(null);
  return (
    <main id={MAIN_CONTENT_ID} tabIndex={-1}>
      <MainFocus />
      <button type="button">Add</button>
      <ul>
        {rows.map((name) => (
          <li key={name}>
            <button type="button" onClick={() => setAsked(name)}>
              Delete {name}
            </button>
          </li>
        ))}
      </ul>
      <button type="button">After the list</button>
      {asked ? (
        <Ask
          onYes={() => {
            setRows(rows.filter((name) => name !== asked));
            setAsked(null);
          }}
        />
      ) : null}
    </main>
  );
}

function Ask({ onYes }: { onYes: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  useFocusTrap(panel, true, () => {});
  return (
    <div ref={panel} role="dialog" aria-label="Delete it?" tabIndex={-1}>
      <button type="button" onClick={onYes}>
        Yes, delete
      </button>
    </div>
  );
}

it.each([
  ["two", false, "Delete three"],
  ["two", true, "Delete one"],
  ["three", false, "After the list"],
  ["one", false, "Delete two"],
])("after %s is deleted, Tab goes on from where it stood (back: %s)", async (name, shiftKey, to) => {
  render(<DeletableRows names={["one", "two", "three"]} />);
  const button = screen.getByRole("button", { name: `Delete ${name}` });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
  act(() => button.focus());
  fireEvent.click(button);
  fireEvent.click(await screen.findByRole("button", { name: "Yes, delete" }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("list")));
  const notMoved = fireEvent.keyDown(document.activeElement as Element, { key: "Tab", shiftKey });
  if (name === "one") {
    // Nothing stood before it: the browser's own Tab from the list is already right.
    expect(notMoved).toBe(true);
    return;
  }
  expect(document.activeElement).toBe(screen.getByRole("button", { name: to }));
});

it("stays by a menu's button when the choice made in the menu takes the button away", async () => {
  const page = (more: boolean) => (
    <main id={MAIN_CONTENT_ID} tabIndex={-1}>
      <MainFocus />
      <div data-testid="bar">
        <button type="button">All</button>
        {more ? (
          <button type="button" aria-controls="states">
            More
          </button>
        ) : null}
        <button type="button">Search</button>
      </div>
      <span>
        {more ? (
          <div role="menu" id="states">
            <div role="menuitem" tabIndex={-1}>
              Archived
            </div>
          </div>
        ) : null}
      </span>
    </main>
  );
  const { rerender } = render(page(true));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
  act(() => screen.getByRole("menuitem").focus());
  rerender(page(false));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("bar")));
  fireEvent.keyDown(document.activeElement as Element, { key: "Tab" });
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Search" }));
});

it("goes on after the form when its save button leaves with the save", async () => {
  const page = (changed: boolean) => (
    <main id={MAIN_CONTENT_ID} tabIndex={-1}>
      <MainFocus />
      <form>
        <div>
          <input aria-label="Opens" />
          <input aria-label="Closes" />
        </div>
        {changed ? <button type="button">Save</button> : null}
      </form>
      <button type="button">Branches</button>
    </main>
  );
  const { rerender } = render(page(true));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
  act(() => screen.getByRole("button", { name: "Save" }).focus());
  rerender(page(false));
  await waitFor(() => expect(document.activeElement?.tagName).toBe("FORM"));
  fireEvent.keyDown(document.activeElement as Element, { key: "Tab" });
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Branches" }));
});

it("says a save once: the message says it, so the button's hidden words stay out of it", async () => {
  function Save({ toast }: { toast?: string }) {
    const save = useMutation({ mutationFn: () => Promise.resolve() });
    const feedback = useActionFeedback(save, { successToast: toast });
    return (
      <ActionButton status={feedback.status} successLabel="Saved" onClick={() => save.mutate()}>
        Save
      </ActionButton>
    );
  }
  const spoken = () => screen.getAllByRole("status").map((region) => region.textContent).filter(Boolean);
  const page = (toast?: string) => (
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <Save toast={toast} />
      </ToastProvider>
    </QueryClientProvider>
  );
  const { unmount } = render(page("Your hours are saved"));
  fireEvent.click(screen.getByRole("button", { name: /Save/ }));
  await waitFor(() => expect(spoken()).toEqual(["Done: Your hours are saved"]));
  unmount();
  // With no message there is only the button to say it.
  render(page());
  fireEvent.click(screen.getByRole("button", { name: /Save/ }));
  await waitFor(() => expect(spoken()).toEqual(["Saved"]));
});

it("gives the focus back to where it was when a message is closed with the keyboard", async () => {
  function Raise() {
    const toasts = useToast();
    return (
      <button type="button" onClick={() => toasts.toast({ kind: "error", title: "Could not send" })}>
        Send
      </button>
    );
  }
  render(
    <ToastProvider>
      <Raise />
    </ToastProvider>,
  );
  const send = screen.getByRole("button", { name: "Send" });
  act(() => send.focus());
  fireEvent.click(send);
  const close = await screen.findByRole("button", { name: "Dismiss" });
  act(() => close.focus());
  fireEvent.click(close);
  expect(document.activeElement).toBe(send);
});

it("goes back to the link that was opened with the keyboard, once the list is there again", async () => {
  const list = (rows: string[]) => (
    <main id={MAIN_CONTENT_ID} tabIndex={-1}>
      <MainFocus />
      {rows.map((row) => (
        <a key={row} href={`#${row}`}>
          {row}
        </a>
      ))}
    </main>
  );
  at.path = window.location.pathname;
  const { rerender } = render(list(["Asha", "Ravi"]));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
  const ravi = screen.getByRole("link", { name: "Ravi" });
  act(() => ravi.focus());
  // Enter on a link is a click with no count.
  fireEvent.click(ravi, { detail: 0 });
  at.path = "/leads/ravi";
  rerender(list([]));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
  fireEvent.popState(window);
  at.path = window.location.pathname;
  rerender(list([]));
  rerender(list(["Asha", "Ravi"]));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("link", { name: "Ravi" })));
  at.path = "/one";
});

it("rests beside a button greyed under the focus, and is given back when the button returns", async () => {
  const page = (busy: boolean) => (
    <main id={MAIN_CONTENT_ID} tabIndex={-1}>
      <MainFocus />
      <ul>
        <li>
          <button type="button" disabled={busy}>
            Not now
          </button>
        </li>
      </ul>
    </main>
  );
  const { rerender } = render(page(false));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
  const button = screen.getByRole("button", { name: "Not now" });
  act(() => button.focus());
  rerender(page(true));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("listitem")));
  rerender(page(false));
  await waitFor(() => expect(document.activeElement).toBe(button));
});
