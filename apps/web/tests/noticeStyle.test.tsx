import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ChecklistRows } from "@/components/console/checklist";
import { NoticeBox, ProblemNotice, type NoticeTone } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";

/**
 * NOTICES ARE QUIET (founder, 11 Oct 2026).
 *
 * The old notice was a cream or rose card with a border, an icon medallion, a bold coloured
 * title and every line in the tone colour, so everything looked equally urgent and read as
 * generated. A notice is now a 2px tone rule on the page's own white, with ink text; several
 * blockers are checklist rows. These cases fail if the tinted card comes back, through the
 * shared components or hand-rolled in a screen.
 */

/** A soft tint behind a block: the card the founder rejected. Pills keep theirs. */
const TINT =
  /\bbg-(?:warn-soft|danger-soft|brand-soft|amber-50|rose-50|yellow-50|red-50|orange-50|emerald-50|sky-50|blue-50|green-50)\b/;
/** Text in a tone colour. */
const TONE_TEXT = /\btext-(?:warn|danger|brand-deep|amber-\d+|rose-\d+|red-\d+|emerald-\d+)\b/;

function classesUnder(root: Element): string[] {
  return [root, ...Array.from(root.querySelectorAll("*"))].map((el) => el.getAttribute("class") ?? "");
}

describe("NoticeBox", () => {
  const tones: NoticeTone[] = ["ok", "info", "warn", "stop", "neutral"];

  it.each(tones)("is a tone rule on white with ink text, never a tinted card (%s)", (tone) => {
    const { container } = render(
      <NoticeBox tone={tone} title="Business type not confirmed" icon={<svg data-testid="icon" />}>
        Calls collect standard details until you choose one.
      </NoticeBox>,
    );
    const box = container.querySelector("[data-notice]");
    expect(box).not.toBeNull();
    const own = box!.getAttribute("class") ?? "";
    expect(own).toContain("border-l-2");
    expect(own).toContain("bg-surface");
    expect(own).not.toMatch(/\brounded/);
    for (const cls of classesUnder(box!)) {
      expect(cls).not.toMatch(TINT);
      expect(cls).not.toMatch(TONE_TEXT);
    }
    // The medallion was the slop: an `icon` is accepted and not drawn.
    expect(screen.queryByTestId("icon")).toBeNull();
  });

  it("puts the action inline, inside the bar", () => {
    const { container } = render(
      <NoticeBox tone="warn" title="Not connected" action={<button type="button">Connect</button>} />,
    );
    const box = container.querySelector("[data-notice]")!;
    expect(box.contains(screen.getByRole("button", { name: "Connect" }))).toBe(true);
  });

  it("keeps the explanation behind an ⓘ rather than on the page", () => {
    render(
      <NoticeBox tone="neutral" title="Pay by bank transfer" info="Three working days to clear.">
        Use the reference on your invoice.
      </NoticeBox>,
    );
    expect(screen.getByRole("button", { name: "About Pay by bank transfer" })).toBeTruthy();
    expect(screen.queryByText("Three working days to clear.")).toBeNull();
  });
});

describe("ProblemNotice", () => {
  it("is one quiet alert: a rule, ink text, retry as a text action", () => {
    const problem = new ApiProblem(503, {
      type: "https://whybvoice.com/problems/upstream_unavailable",
      title: "Service unavailable",
      detail: "We could not load your calls.",
      remediation: "Try again in a minute.",
      retryable: true,
      kind: "transient",
      trace_id: "abc123",
    });
    const { container } = render(<ProblemNotice error={problem} onRetry={() => undefined} />);
    const alert = screen.getByRole("alert");
    expect(alert.getAttribute("class")).toContain("border-l-2");
    for (const cls of classesUnder(alert)) {
      expect(cls).not.toMatch(TINT);
      expect(cls).not.toMatch(/\b(?:bg|text|border)-rose-/);
    }
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    // The button says it: the same words in a line above it were one instruction read twice.
    expect(container.textContent).not.toContain("Try again in a minute.");
  });

  it("keeps the server's own advice, and the plain one where there is no button", () => {
    const problem = (remediation: string, retryable: boolean) =>
      new ApiProblem(retryable ? 503 : 409, {
        type: "https://whybvoice.com/problems/upstream_unavailable",
        title: "Service unavailable",
        detail: "We could not load your calls.",
        remediation,
        retryable,
        kind: retryable ? "transient" : "conflict",
        trace_id: "abc123",
      });
    const { rerender } = render(
      <ProblemNotice error={problem("Try again in a minute, once the update has finished.", true)} onRetry={() => undefined} />,
    );
    expect(screen.getByText("Try again in a minute, once the update has finished.")).toBeTruthy();
    rerender(<ProblemNotice error={problem("Try again in a minute.", false)} />);
    expect(screen.getByText("Try again in a minute.")).toBeTruthy();
  });

  it("says a failed read once: what it was, and the button", () => {
    const general = new ApiProblem(500, {
      type: "https://whybvoice.com/problems/internal",
      title: "We could not finish that",
      detail: "Something on our side stopped this from going through.",
      remediation: "Try again in a moment. If it keeps happening, contact us.",
      retryable: true,
      kind: "transient",
    });
    const { container, rerender } = render(
      <ProblemNotice what="Your calls did not load." error={general} onRetry={() => undefined} />,
    );
    expect(container.textContent).toBe("Your calls did not load.If it keeps happening, contact us.Try again");
    expect(screen.getByRole("link", { name: "contact us" }).getAttribute("href")).toMatch(/^mailto:.+@/);
    // A sentence that says more than "it failed" stays.
    const told = new ApiProblem(503, { ...general, title: "Paused", detail: "Calls are being moved.", status: 503 } as never);
    rerender(<ProblemNotice what="Your calls did not load." error={told} onRetry={() => undefined} />);
    expect(container.textContent).toContain("Calls are being moved.");
  });
});

describe("ProblemNotice given nothing but the error", () => {
  const FAILED = new ApiProblem(500, {
    type: "https://whybvoice.com/problems/internal",
    title: "We could not load this",
    detail: "We could not load this.",
    remediation: "Try again in a minute.",
    retryable: true,
    kind: "transient",
  });
  const read = vi.fn<() => Promise<string>>();
  function Screen() {
    const query = useQuery({ queryKey: ["one"], queryFn: read, retry: false });
    return query.error ? <ProblemNotice error={query.error} /> : <p>{query.data ?? "Loading"}</p>;
  }
  const page = (inside: React.ReactNode) =>
    render(<QueryClientProvider client={new QueryClient()}>{inside}</QueryClientProvider>);

  it("asks again for the read that failed", async () => {
    read.mockRejectedValueOnce(FAILED).mockResolvedValueOnce("Here it is");
    page(<Screen />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Here it is")).toBeTruthy();
  });

  it("never offers to repeat a save", async () => {
    const save = vi.fn<() => Promise<string>>().mockRejectedValue(FAILED);
    function Form() {
      const mutation = useMutation({ mutationFn: () => save() });
      return (
        <>
          <button onClick={() => mutation.mutate()}>Save</button>
          <ProblemNotice error={mutation.error} />
        </>
      );
    }
    page(<Form />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  });

  it("leaves campaign screens as they are", async () => {
    window.history.replaceState({}, "", "/c/acme/campaigns");
    read.mockRejectedValueOnce(FAILED);
    page(<Screen />);
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    window.history.replaceState({}, "", "/");
  });
});

describe("ChecklistRows", () => {
  it("says each status in words, one action per row, the reason behind ⓘ", () => {
    render(
      <ChecklistRows
        heading="Waiting on us"
        rows={[
          {
            id: "kyc",
            label: "Identity (KYC)",
            status: "not_started",
            statusText: "Not filed",
            info: "Blocks all outbound calling.",
            link: { href: "/admin/tenants/t1/kyc", label: "Open" },
          },
          { id: "first", label: "First campaign", status: "waiting", statusText: "Waiting for review" },
        ]}
      />,
    );
    expect(screen.getByRole("heading", { name: "Waiting on us" })).toBeTruthy();
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Not filed");
    expect(rows[1].textContent).toContain("Waiting for review");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.queryByText("Blocks all outbound calling.")).toBeNull();
  });
});

/* ── Hand-rolled tinted notices ─────────────────────────────────────────────────────── */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../src");

/**
 * Files still allowed a tinted block, each with why. Marketing mockups draw the product as
 * an illustration and the legal renderer is not console chrome. Everything else uses
 * `NoticeBox`, `ChecklistRows` or `NOTICE_BASE`.
 */
const ALLOWED: Record<string, string> = {
  "app/roi/page.tsx": "marketing page",
  "components/marketing/estate/contentPage.tsx": "the agent's side of a written-out call",
  "components/marketing/home/mockups/featureMockups.tsx": "marketing illustration",
  "components/marketing/scenes/scenes.tsx": "the two sides of a written-out call",
  "components/marketing/home/mockups/heroCall.tsx": "the two sides of a written-out call",
  "components/marketing/industries/industryCall.tsx": "the two sides of a written-out call",
  "components/marketing/pageShell.tsx": "marketing page",
  "components/marketing/scenes/referenceScenes.tsx": "the agent's side of a written-out call",
  "components/marketing/pricing/billingMockups.tsx": "marketing illustration",
  "components/marketing/roiCalculator.tsx": "marketing page",
  "lib/legal/document.tsx": "the legal document renderer, hashed content beside it",
  // A SELECTED option in a picker, not a notice: the tint marks the choice.
  "components/voicePicker.tsx": "selected option",
  "components/copilot/workspace/Routines.tsx": "selected day toggle",
  "app/c/[slug]/agents/first/QuestionAnswers.tsx": "selected answer among the choices",
  "app/c/[slug]/agents/first/TypeToIt.tsx": "a question to tap and send (its hover ground)",
  "app/c/[slug]/agents/first/BriefComposer.tsx": "the recorder button's own colours",
  "app/c/[slug]/agents/first/MeetSheet.tsx": "the sheet's tinted half, on a phone a band across it",
  "app/c/[slug]/lead-sources/CallingPlan.tsx": "selected day and retry toggles",
  "app/admin/ops/voice-comparison/VoiceComparisonScreen.tsx": "the chosen score among five, not a notice",
  // A form, not a notice: the inset that asks for a reason and the typed phrase before an
  // operator's account is changed, red only for revoke and promote.
  "app/admin/operators/rowConfirmations.tsx": "confirmation form inset",
  "app/(public)/compare/[slug]/page.tsx": "marketing page (the unpublished-draft bar)",
  "components/marketing/home/closing.tsx": "marketing page (a link's hover ground)",
};

/** Other lanes are editing these right now; they move with the rest in the next pass. */
const PENDING: ReadonlySet<string> = new Set([]);

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.name.endsWith(".tsx") ? [path] : [];
  });
}

/** A class string that paints a tinted, bordered, padded block: a hand-rolled notice card. */
function tintedBlocks(text: string): string[] {
  const strings = text.match(/"[^"\n]*"|`[^`]*`/g) ?? [];
  return strings.filter(
    (s) =>
      TINT.test(s) &&
      !/rounded-full/.test(s) &&
      /\bborder\b|\bborder-/.test(s) &&
      /\b(?:p|px|py)-\d/.test(s),
  );
}

describe("no hand-rolled tinted notice cards", () => {
  it("finds none outside the allowed files", () => {
    const found: string[] = [];
    for (const file of tsxFiles(SRC)) {
      const rel = relative(SRC, file).split("\\").join("/");
      if (Object.hasOwn(ALLOWED, rel) || PENDING.has(rel)) continue;
      for (const hit of tintedBlocks(readFileSync(file, "utf8"))) found.push(`${rel}: ${hit.slice(0, 90)}`);
    }
    expect(found).toEqual([]);
  });
});

describe("a notice that names what failed", () => {
  const down = new ApiProblem(503, { title: "We could not load this", detail: "We could not load this.", retryable: true });

  it("makes a sentence of a bare name, so it says that it failed", () => {
    render(<ProblemNotice what="Your alerts" error={down} onRetry={() => {}} />);
    expect(screen.getByRole("alert").textContent).toContain("Your alerts did not load.");
  });

  it.each(["Your team did not load.", "Nothing was switched", "No preview was generated"])("leaves the sentence %j as it is", (what) => {
    render(<ProblemNotice what={what} error={down} onRetry={() => {}} />);
    expect(screen.getByText(what)).toBeTruthy();
  });
});
