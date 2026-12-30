import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
const here = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => here.path }));

import { ToastProvider } from "@/components/arc/toast";
import { Drawer } from "@/components/console/drawer";
import { Tabs } from "@/components/interior/tabs";
import { LeaveGuard, useOpenPage } from "@/components/leaveGuard";
import { ProblemNotice } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/** A form nobody wired: its words live inside the drawer and are gone when it closes. */
function PlainForm() {
  const [name, setName] = useState("Asha");
  return (
    <>
      <input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <input aria-label="Find" type="search" />
    </>
  );
}

function type(label: string, value: string) {
  const field = screen.getByLabelText(label);
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value } });
}

describe("a drawer nobody told about its form", () => {
  const open = (props: { dirty?: boolean } = {}) => {
    const onClose = vi.fn();
    render(
      <Drawer open onClose={onClose} title="Log a request" {...props}>
        <PlainForm />
      </Drawer>,
    );
    return onClose;
  };
  const escape = () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

  it("asks before Escape throws typed words away, and keeps them", () => {
    const onClose = open();
    type("Name", "Asha Rao");
    escape();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Asha Rao");
  });

  it.each([
    ["nothing was typed", () => fireEvent.focus(screen.getByLabelText("Name"))],
    ["the words were put back", () => (type("Name", "Asha Rao"), type("Name", "Asha"))],
    ["only a search was typed", () => type("Find", "asha")],
  ])("closes at once when %s", (_, act) => {
    const onClose = open();
    act();
    escape();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("believes a caller that says nothing is worth keeping", () => {
    const onClose = open({ dirty: false });
    type("Name", "Asha Rao");
    escape();
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("a tab pressed over unsaved typing", () => {
  function Form() {
    const [words, setWords] = useState("");
    useUnsavedGuard(words !== "");
    return <input aria-label="Name" value={words} onChange={(e) => setWords(e.target.value)} />;
  }
  const page = (kept: string[] = []) =>
    render(
      <Tabs
        items={[
          { value: "one", label: "One" },
          { value: "two", label: "Two" },
        ]}
        keepMounted={kept}
        renderPanel={(value) => (value === "one" ? <Form /> : <p>The other one</p>)}
      />,
    );
  const press = () => fireEvent.click(screen.getByRole("tab", { name: "Two" }));

  it("asks first, keeps the words on Keep editing, and goes on Discard changes", () => {
    page();
    type("Name", "Asha Rao");
    press();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Asha Rao");
    press();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.getByText("The other one")).toBeTruthy();
  });

  it("moves at once when nothing is lost", () => {
    const { unmount } = page();
    press();
    expect(screen.getByText("The other one")).toBeTruthy();
    unmount();
    page(["one"]);
    type("Name", "Asha Rao");
    press();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("The other one")).toBeTruthy();
  });
});

describe("a link pressed over unsaved typing", () => {
  beforeEach(() => push.mockClear());

  // Plain links: the guard listens to the press itself, whatever drew the link.
  const LEADS = "/c/sri/leads";
  function Page({ dirty }: { dirty: boolean }) {
    useUnsavedGuard(dirty);
    return (
      <>
        <LeaveGuard />
        <a href={LEADS}>Leads</a>
        <a href={LEADS} target="_blank" rel="noreferrer">New tab</a>
        <a href="#here">Here</a>
      </>
    );
  }
  /** Whether the press was held back. */
  const press = (name: string) => !fireEvent.click(screen.getByRole("link", { name }));

  it("asks, stays on Keep editing, and goes on Discard changes", () => {
    render(<Page dirty />);
    expect(press("Leads")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(push).not.toHaveBeenCalled();
    press("Leads");
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(push).toHaveBeenCalledExactlyOnceWith("/c/sri/leads");
  });

  it("asks before the browser's Back too, hides it from the router, and makes it again on Discard changes", async () => {
    window.history.pushState(null, "", "/c/sri/leads");
    window.history.pushState(null, "", "/c/sri/agents/new");
    here.path = "/c/sri/agents/new";
    const router = vi.fn();
    window.addEventListener("popstate", router);
    try {
      const { rerender } = render(<Page dirty />);
      act(() => window.history.back());
      expect(await screen.findByRole("dialog", { name: "Leave without saving?" })).toBeTruthy();
      await waitFor(() => expect(window.location.pathname).toBe("/c/sri/agents/new"));
      fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
      expect(router).not.toHaveBeenCalled();

      act(() => window.history.back());
      fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
      await waitFor(() => expect(router).toHaveBeenCalledOnce());
      expect(window.location.pathname).toBe("/c/sri/leads");

      act(() => window.history.forward());
      await waitFor(() => expect(router).toHaveBeenCalledTimes(2));
      rerender(<Page dirty={false} />);
      act(() => window.history.back());
      await waitFor(() => expect(router).toHaveBeenCalledTimes(3));
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      window.removeEventListener("popstate", router);
      here.path = "/";
    }
  });

  it("leaves a clean page, a new tab and a jump inside the page alone", () => {
    const { rerender } = render(<Page dirty />);
    expect(press("New tab")).toBe(false);
    expect(press("Here")).toBe(false);
    rerender(<Page dirty={false} />);
    expect(press("Leads")).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("a failed read", () => {
  const ourFault = (wasRead: boolean, kind = "internal") =>
    Object.assign(new ApiProblem(500, { kind, detail: "It broke.", retryable: false }), { wasRead });
  const offered = (error: ApiProblem) => {
    const { unmount } = render(<ProblemNotice error={error} onRetry={() => {}} />);
    const there = screen.queryByRole("button", { name: "Try again" }) !== null;
    unmount();
    return there;
  };

  it("offers Try again even when the server calls its failure final", () => {
    expect(offered(ourFault(true))).toBe(true);
  });

  it("does not offer it for a write, or for a refusal that asking again cannot change", () => {
    expect(offered(ourFault(false))).toBe(false);
    expect(offered(ourFault(true, "permission"))).toBe(false);
  });
});

describe("a refusal that names one field", () => {
  const refused = (...messages: string[]) =>
    new ApiProblem(422, {
      kind: "validation",
      title: "Check what you entered",
      detail: messages.join(" "),
      retryable: false,
      fields: messages.map((message, at) => ({ field: `f${at}`, rule: "value", message })),
    });

  it("says its sentence once", () => {
    render(<ProblemNotice error={refused("Name can be at most 120 characters.")} />);
    expect(screen.getAllByText("Name can be at most 120 characters.")).toHaveLength(1);
  });

  it("still lists each one where there are several", () => {
    render(<ProblemNotice error={refused("Give a name.", "Give a number.")} />);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Give a name.", "Give a number."]);
  });
});

describe("a link pressed while the browser is offline", () => {
  it("stays on the page and says why, instead of the browser's own error screen", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const followed = vi.fn((event: React.MouseEvent) => event.preventDefault());
    try {
      render(
        <ToastProvider>
          <LeaveGuard />
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/c/acme/leads" onClick={followed}>
            Leads
          </a>
        </ToastProvider>,
      );
      fireEvent.click(screen.getByRole("link", { name: "Leads" }));
      expect(followed).not.toHaveBeenCalled();
      expect(await screen.findByText("That page opens once you are connected.")).toBeTruthy();
      online.mockReturnValue(true);
      fireEvent.click(screen.getByRole("link", { name: "Leads" }));
      expect(followed).toHaveBeenCalledTimes(1);
    } finally {
      online.mockRestore();
    }
  });

  it("also holds a link to the page it is on, which the router would fetch again, and lets a jump or a part opened here through", async () => {
    window.history.pushState(null, "", "/c/acme/calls");
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const followed = vi.fn((event: React.MouseEvent) => event.preventDefault());
    // A screen that opens its own parts takes the press on the document, as an agent's rows do.
    const opened = vi.fn((event: MouseEvent) => {
      if ((event.target as HTMLAnchorElement).search === "?section=voice") event.preventDefault();
    });
    document.addEventListener("click", opened, true);
    try {
      render(
        <ToastProvider>
          <LeaveGuard />
          {["/c/acme/calls", "/c/acme/calls?status=missed", "/c/acme/calls#latest", "/c/acme/calls?section=voice"].map((href) => (
            <a key={href} href={href} onClick={followed}>
              {href}
            </a>
          ))}
        </ToastProvider>,
      );
      const press = (name: string) => fireEvent.click(screen.getByRole("link", { name }));
      press("/c/acme/calls");
      press("/c/acme/calls?status=missed");
      expect(followed).not.toHaveBeenCalled();
      expect(await screen.findByText("That page opens once you are connected.")).toBeTruthy();
      press("/c/acme/calls#latest");
      press("/c/acme/calls?section=voice");
      expect(followed).toHaveBeenCalledTimes(2);
    } finally {
      document.removeEventListener("click", opened, true);
      online.mockRestore();
      window.history.replaceState(null, "", "/");
    }
  });

  it("holds a button that opens a page in the same way", async () => {
    push.mockClear();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    function CallBack() {
      const openPage = useOpenPage();
      return <button onClick={() => openPage("/c/acme/make-a-call")}>Call back</button>;
    }
    try {
      render(
        <ToastProvider>
          <CallBack />
        </ToastProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Call back" }));
      expect(push).not.toHaveBeenCalled();
      expect(await screen.findByText("That page opens once you are connected.")).toBeTruthy();
      online.mockReturnValue(true);
      fireEvent.click(screen.getByRole("button", { name: "Call back" }));
      expect(push).toHaveBeenCalledTimes(1);
    } finally {
      online.mockRestore();
    }
  });
});
