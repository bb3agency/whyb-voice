/**
 * Several changes on one card (D-1316): a tick for each, one press, and a true account of what
 * became of every one; and an answer that grows on screen without redrawing what is there.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AnswerText } from "../src/components/copilot/answerText";
import { ProposalCard } from "../src/components/copilot/ProposalCard";
import type { Session } from "../src/lib/api/client";
import type { CopilotProposal } from "../src/lib/copilot/types";

const SESSION = { orgSlug: "sunrise" } as Session;

function change(title: string, rest: Partial<CopilotProposal> = {}): CopilotProposal {
  return {
    token: `token ${title}`,
    tool: "lead_rename",
    title,
    summary: `${title}. Nothing changes until you confirm.`,
    object_type: "lead",
    object_id: "l1",
    current: "Before",
    proposed: "After",
    cost: null,
    reversal: "You can change it back.",
    expires_at: "2999-01-01T00:00:00Z",
    ...rest,
  };
}

const CARD = change("Rename Ravi", { more: [change("Pause Diwali"), change("Stop calling Sita")] });

function done(detail: string, applied = true) {
  return {
    status: "done",
    detail,
    outcome: { tool: "lead_rename", object_type: "lead", object_id: "l1", applied, detail, queued: false },
  };
}

/** Answer the confirm with `results`, keeping every body that was sent. */
function stubConfirm(answers: { status: number; body: unknown }[]) {
  const sent: string[][] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes("/v1/copilot/confirm-set")) return new Response("{}", { status: 200 });
      const text = input instanceof Request ? await input.text() : String(init?.body);
      sent.push((JSON.parse(text) as { tokens: string[] }).tokens);
      const answer = answers.shift();
      if (answer === undefined) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(answer.body), {
        status: answer.status,
        headers: { "content-type": answer.status === 200 ? "application/json" : "application/problem+json" },
      });
    }),
  );
  return sent;
}

function show(
  proposal = CARD,
  handlers: { onDismiss?: () => void; onDecided?: () => void } = {},
  client = new QueryClient(),
) {
  return render(
    <QueryClientProvider client={client}>
      <ProposalCard
        session={SESSION}
        proposal={proposal}
        confirmable
        onDismiss={handlers.onDismiss ?? vi.fn()}
        onDecided={handlers.onDecided}
      />
    </QueryClientProvider>,
  );
}

async function press(name: string | RegExp) {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  await act(async () => {
    fireEvent.click(button);
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("a card that lists several changes", () => {
  it("shows each with a tick, and sends the ticked ones in the card's order", async () => {
    const sent = stubConfirm([
      { status: 200, body: { results: [done("Ravi is Ravi Teja now."), done("Sita is not called.")] } },
    ]);
    const onDecided = vi.fn();
    show(CARD, { onDecided });
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([true, true, true]);
    expect(screen.getByRole("button", { name: "Make 3 changes" })).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: /Pause Diwali/ }));
    await press("Make 2 changes");

    expect(sent).toEqual([["token Rename Ravi", "token Stop calling Sita"]]);
    const card = await screen.findByRole("group", { name: "2 changes made" });
    expect(within(card).getByText("Ravi is Ravi Teja now.")).toBeTruthy();
    expect(within(card).getByText("You left this one out.")).toBeTruthy();
    expect(document.activeElement).toBe(card);
    expect(onDecided).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: /^Make/ })).toBeNull();
  });

  it("says which was not made, and why, beside the ones that were", async () => {
    stubConfirm([
      {
        status: 200,
        body: {
          results: [
            done("Ravi is Ravi Teja now."),
            { status: "failed", detail: "That campaign has ended.", outcome: null },
            { status: "skipped", detail: "Not tried.", outcome: null },
          ],
        },
      },
    ]);
    show();
    await press("Make 3 changes");
    const card = await screen.findByRole("group", { name: "1 of 3 changes made" });
    expect(within(card).getByText("That campaign has ended.")).toBeTruthy();
    expect(within(card).getAllByText(", not made")).toHaveLength(2);
  });

  it("waits for a tick, and is one change when one is left", async () => {
    const sent = stubConfirm([]);
    show();
    for (const box of screen.getAllByRole("checkbox").slice(1)) fireEvent.click(box);
    expect(screen.getByRole("button", { name: "Make 1 change" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("checkbox")[0]!);
    expect(screen.getByText("Tick at least one change.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Make 0 changes/ }));
    expect(sent).toEqual([]);
  });

  it("keeps its button after a lost connection: the server takes each change once", async () => {
    const sent = stubConfirm([]);
    show();
    await press("Make 3 changes");
    const again = await screen.findByRole("button", { name: "Try again: Make 3 changes" });
    expect(screen.getByText("Suggestion. Some of it may have gone through.")).toBeTruthy();
    await act(async () => {
      fireEvent.click(again);
    });
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual(sent[0]);
  });

  it("keeps the ticks it sent when nobody knows what was made, and reads the pages again after", async () => {
    const already = { status: "already", detail: "This was already done.", outcome: null };
    const answers: { status: number; body: unknown }[] = [];
    const sent = stubConfirm(answers);
    const client = new QueryClient();
    const refresh = vi.spyOn(client, "invalidateQueries");
    show(CARD, {}, client);
    await press("Make 3 changes");
    await screen.findByText("Suggestion. Some of it may have gone through.");
    // Unticked now, one that was made would be shown as left out.
    for (const box of screen.getAllByRole("checkbox")) expect(box.hasAttribute("disabled")).toBe(true);
    expect(refresh).not.toHaveBeenCalled();

    answers.push({ status: 200, body: { results: [already, already, already] } });
    await press("Try again: Make 3 changes");
    expect(await screen.findByRole("group", { name: "3 changes made" })).toBeTruthy();
    expect(sent[1]).toEqual(sent[0]);
    expect(refresh).toHaveBeenCalled();
  });

  it("does not say nothing was changed when it runs out after a lost answer", async () => {
    stubConfirm([]);
    const soon = new Date(Date.now() + 1500).toISOString();
    show({ ...CARD, expires_at: soon });
    await press("Make 3 changes");
    await screen.findByText("Suggestion. Some of it may have gone through.");
    expect(await screen.findByText(/^These suggestions have expired\. Check which were made/, {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByText(/nothing was changed/)).toBeNull();
  });

  it("goes when the first of its changes can no longer be confirmed", () => {
    show({ ...CARD, more: [change("Pause Diwali", { expires_at: "2020-01-01T00:00:00Z" })] });
    expect(screen.queryByRole("button", { name: /^Make/ })).toBeNull();
    expect(screen.getByText(/These suggestions have expired and nothing was changed/)).toBeTruthy();
  });

  it("is the ordinary card when there is one change", () => {
    show(change("Rename Ravi"));
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Rename Ravi" })).toBeTruthy();
  });
});

describe("an answer that grows", () => {
  it("fades in only the sentence that arrived and leaves the words on screen alone", () => {
    const { container, rerender } = render(<AnswerText text="You have 12 leads. " reveal />);
    const first = container.querySelector("p > span");
    rerender(<AnswerText text="You have 12 leads. **Two** are hot. " reveal />);
    const spans = container.querySelectorAll("p > span");
    expect(spans).toHaveLength(2);
    expect(spans[0]).toBe(first);
    expect(spans[0]!.className).toBe("");
    expect(spans[1]!.className).toBe("answer-reveal-text");
    expect(spans[1]!.querySelector("strong")?.textContent).toBe("Two");
    expect(container.textContent).toBe("You have 12 leads. Two are hot. ");
  });

  it("fades in a line that joins a list, not the lines above it", () => {
    const { container, rerender } = render(<AnswerText text={"- Ravi called\n"} reveal />);
    rerender(<AnswerText text={"- Ravi called\n- Sita called\n"} reveal />);
    const lines = [...container.querySelectorAll("li")];
    expect(lines.map((line) => line.className)).toEqual(["", "answer-reveal"]);
  });

  it("never splits bold across two pieces", () => {
    const { container, rerender } = render(<AnswerText text="It is **very" reveal />);
    rerender(<AnswerText text="It is **very hot** today" reveal />);
    expect(container.querySelector("strong")?.textContent).toBe("very hot");
  });
});
