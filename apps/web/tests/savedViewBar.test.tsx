import { useState } from "react";
import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SavedViewBar, type SaveViewVars } from "@/components/console/savedViewBar";
import { ConfirmDialog } from "@/components/confirmDialog";
import { ApiProblem, type Session } from "@/lib/api/client";

type Body = { name: string; filters: { status: string | null; when?: null } };
type View = Body & { id: string };

const MISSED: View = { id: "v1", name: "Missed", filters: { status: "missed" } };
const TAKEN = new ApiProblem(409, {
  type: "https://whybvoice.com/problems/conflict",
  title: "That name is taken",
  detail: "You already have a view called Missed.",
  remediation: "Pick another name.",
  retryable: false,
  kind: "conflict",
});

const saved = vi.fn<(vars: SaveViewVars<Body>) => Promise<View>>();
const removed = vi.fn<(id: string) => Promise<void>>();
const useSave = () => useMutation({ mutationFn: (vars: SaveViewVars<Body>) => saved(vars) });
const useRemove = () => useMutation({ mutationFn: (id: string) => removed(id) });

function Screen() {
  const [chosen, setChosen] = useState<string>();
  const [status, setStatus] = useState<string | null>(null);
  return (
    <>
      <button onClick={() => setStatus("handled")}>Only handled</button>
      <SavedViewBar<View, Body>
        views={[MISSED]}
        error={null}
        activeViewId={chosen}
        canWrite
        writeReason={null}
        onApply={(view) => {
          setChosen(view?.id);
          setStatus(view?.filters.status ?? null);
        }}
        bodyFor={(name) => ({ name, filters: { status, when: null } })}
        session={{} as Session}
        useSave={useSave as never}
        useRemove={useRemove as never}
        allLabel="All calls"
        describe={(view) => String(view.filters.status)}
        rollingNote={null}
      />
    </>
  );
}

const page = (inside: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{inside}</QueryClientProvider>);

beforeEach(() => {
  saved.mockReset();
  removed.mockReset();
});

describe("SavedViewBar", () => {
  it("offers Update only once the filters differ from the view, and says they do", async () => {
    page(<Screen />);
    fireEvent.change(screen.getByLabelText("Saved view"), { target: { value: "v1" } });
    expect(await screen.findByText("Shows missed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Update/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Only handled" }));
    expect(await screen.findByText("Changed since you saved it.")).toBeTruthy();
    expect(screen.queryByText("Shows missed.")).toBeNull();
    saved.mockResolvedValue(MISSED);
    fireEvent.click(screen.getByRole("button", { name: /Update “Missed”/ }));
    await waitFor(() =>
      expect(saved).toHaveBeenCalledWith({ viewId: "v1", body: { name: "Missed", filters: { status: "handled", when: null } } }),
    );
  });

  it("leaves alone the filters changed while a new view was being saved", async () => {
    page(<Screen />);
    let answer: (view: View) => void = () => {};
    saved.mockReturnValue(new Promise<View>((done) => (answer = done)));
    fireEvent.click(screen.getByRole("button", { name: "Save this view" }));
    fireEvent.change(screen.getByLabelText("Name this view"), { target: { value: "Everyone" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(screen.getByRole("button", { name: "Only handled" }));
    answer({ id: "v1", name: "Everyone", filters: { status: null } });
    await waitFor(() => expect(screen.queryByLabelText("Name this view")).toBeNull());
    // Saving again sends what is on screen: the filter chosen meanwhile is still on.
    fireEvent.click(screen.getByRole("button", { name: "Save this view" }));
    fireEvent.change(screen.getByLabelText("Name this view"), { target: { value: "Handled" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(saved).toHaveBeenLastCalledWith({ body: { name: "Handled", filters: { status: "handled", when: null } } }),
    );
  });

  it("asks before it deletes a view", async () => {
    page(<Screen />);
    fireEvent.change(screen.getByLabelText("Saved view"), { target: { value: "v1" } });
    fireEvent.click(await screen.findByRole("button", { name: "Delete view" }));
    expect(removed).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Delete the view “Missed”?" });
    removed.mockResolvedValue();
    fireEvent.click([...dialog.querySelectorAll("button")].find((one) => one.textContent?.includes("Delete view"))!);
    await waitFor(() => expect(removed).toHaveBeenCalledWith("v1"));
    await waitFor(() => expect((screen.getByLabelText("Saved view") as HTMLSelectElement).value).toBe(""));
  });

  it("drops a refused name with the box it was typed in, and on the next letter", async () => {
    saved.mockRejectedValue(TAKEN);
    page(<Screen />);
    const refuse = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save this view" }));
      fireEvent.change(screen.getByLabelText("Name this view"), { target: { value: "Missed" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(await screen.findByText("You already have a view called Missed.")).toBeTruthy();
    };
    await refuse();
    expect(document.activeElement).toBe(screen.getByLabelText("Name this view"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save this view" })));
    await waitFor(() => expect(screen.queryByText("You already have a view called Missed.")).toBeNull());
    await refuse();
    fireEvent.change(screen.getByLabelText("Name this view"), { target: { value: "Missed 2" } });
    await waitFor(() => expect(screen.queryByText("You already have a view called Missed.")).toBeNull());
  });
});

it("leaves only the way out of a question the server has answered for good", () => {
  const asked = (error: unknown) => (
    <ConfirmDialog title="Cancel it?" confirmLabel="Yes, cancel it" pendingLabel="Cancelling…" status={error ? "refused" : "idle"} error={error} onCancel={() => {}} onConfirm={() => {}}>
      It will not ring.
    </ConfirmDialog>
  );
  const { rerender } = render(asked(null));
  expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  rerender(asked(TAKEN));
  expect((screen.getByRole("button", { name: /Yes, cancel it/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
});
