import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScriptPartsEditor } from "@/app/c/[slug]/agents/[agentId]/script/ScriptPartsEditor";
import { PARTS } from "@/app/c/[slug]/agents/[agentId]/script/scriptDiff";
import { EMPTY_SCRIPT, type CallScript } from "@/lib/api/script";

import { expectNoA11yViolations } from "./a11y";

const SCRIPT: CallScript = {
  ...EMPTY_SCRIPT,
  schema_version: 2,
  goal: "Book a service visit.\nThen confirm the day.",
  opening_line: "Hello, this is the service desk.",
  stages: [
    {
      id: "greet",
      name: "Greet",
      mode: "guide",
      instruction: "Say who you are.",
      sounds_like: "",
      branches: [],
      otherwise: "",
      collect: [],
      position: null,
    },
  ],
};

const CANVAS = ["opening_line", "outbound_opening_line"] as const;

const toggle = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });

describe("a saved script, edited one part at a time", () => {
  it("lists each part by name with a one-line preview, and no fields until one is opened", async () => {
    const { container } = render(
      <ScriptPartsEditor script={SCRIPT} leaveOut={CANVAS} steps={false} onSave={() => {}} onClose={() => {}} />,
    );
    const goal = toggle("The goal");
    expect(goal.getAttribute("aria-expanded")).toBe("false");
    expect(goal.textContent).toContain("Book a service visit.");
    expect(goal.textContent).not.toContain("Then confirm the day.");
    // Parts with nothing in them stand together, after the written ones.
    const empty = screen.getByRole("heading", { name: "Not written yet" });
    expect(empty.compareDocumentPosition(toggle("Its role")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(empty.compareDocumentPosition(goal) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    await expectNoA11yViolations(container, "script parts list");
  });

  it("leaves out the parts the canvas edits, the steps, and parts nobody can add to while empty", () => {
    render(<ScriptPartsEditor script={SCRIPT} leaveOut={CANVAS} steps={false} onSave={() => {}} onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: /^First thing it says/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Greet/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Example call/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^What each step must reach/ })).toBeNull();
    expect(toggle("Quick facts")).toBeTruthy();
  });

  it("lists the opening line and each step where nothing else edits them", () => {
    render(<ScriptPartsEditor script={SCRIPT} leaveOut={["outbound_purpose", "outbound_opening_line"]} onSave={() => {}} onClose={() => {}} />);
    expect(toggle("First thing it says").textContent).toContain("Hello, this is the service desk.");
    fireEvent.click(toggle("Greet"));
    expect((screen.getByRole("textbox", { name: "Step name" }) as HTMLInputElement).value).toBe("Greet");
    expect(screen.queryByRole("button", { name: /^Why you are calling/ })).toBeNull();
  });

  it("opens one part at a time and saves the whole script with only that part changed", () => {
    const onSave = vi.fn();
    const { rerender } = render(
      <ScriptPartsEditor script={SCRIPT} leaveOut={CANVAS} steps={false} onSave={onSave} onClose={() => {}} />,
    );
    fireEvent.click(toggle("Its role"));
    fireEvent.click(toggle("The goal"));
    expect(toggle("Its role").getAttribute("aria-expanded")).toBe("false");
    expect(toggle("The goal").getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    const save = screen.getByRole("button", { name: "Save The goal" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "The goal" }), { target: { value: "Book a visit." } });
    // Pip or a colleague saves meanwhile: the save still says which script it was edited from,
    // so the server keeps theirs.
    const theirs = { ...SCRIPT, ending: "Thank them." };
    rerender(<ScriptPartsEditor script={theirs} leaveOut={CANVAS} steps={false} onSave={onSave} onClose={() => {}} />);
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith({ ...SCRIPT, goal: "Book a visit." }, SCRIPT);
  });

  it("brings the part a press named onto the screen, which may open below a phone's edge", async () => {
    const shown: string[] = [];
    const scroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function () {
      shown.push(this.textContent ?? "");
    };
    render(
      <ScriptPartsEditor script={SCRIPT} leaveOut={CANVAS} steps={false} show={{ stageId: null, part: "faqs" }} onSave={() => {}} onClose={() => {}} />,
    );
    expect(toggle("Quick facts").getAttribute("aria-expanded")).toBe("true");
    await vi.waitFor(() => expect(shown.some((words) => words.startsWith("Quick facts"))).toBe(true));
    Element.prototype.scrollIntoView = scroll;
  });

  it("asks for Save or Cancel before another part opens over unsaved words, and Cancel drops them", () => {
    const onSave = vi.fn();
    render(<ScriptPartsEditor script={SCRIPT} leaveOut={CANVAS} steps={false} onSave={onSave} onClose={() => {}} />);
    fireEvent.click(toggle("The goal"));
    fireEvent.change(screen.getByRole("textbox", { name: "The goal" }), { target: { value: "Something else." } });
    fireEvent.click(toggle("Its role"));
    expect(toggle("The goal").getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Save or cancel this part first.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel The goal" }));
    expect(toggle("The goal").getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle("The goal"));
    expect((screen.getByRole("textbox", { name: "The goal" }) as HTMLTextAreaElement).value).toBe(SCRIPT.goal);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("holds Save on the builder's own problem with that part", () => {
    const onSave = vi.fn();
    render(<ScriptPartsEditor script={SCRIPT} leaveOut={CANVAS} steps={false} onSave={onSave} onClose={() => {}} />);
    fireEvent.click(toggle("Your business in one line"));
    const field = screen.getByRole("textbox", { name: "Your business in one line" });
    fireEvent.change(field, { target: { value: "x".repeat(201) } });
    fireEvent.click(screen.getByRole("button", { name: "Save Your business in one line" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });

  it("closes the part a save went through on, and leaves the list open for the next", () => {
    const onClose = vi.fn();
    const props = { leaveOut: CANVAS, steps: false, onSave: () => {}, onClose };
    const { rerender } = render(<ScriptPartsEditor script={SCRIPT} {...props} />);
    fireEvent.click(toggle("The goal"));
    fireEvent.change(screen.getByRole("textbox", { name: "The goal" }), { target: { value: "Book a visit." } });
    rerender(<ScriptPartsEditor script={SCRIPT} {...props} saving />);
    rerender(<ScriptPartsEditor script={{ ...SCRIPT, goal: "Book a visit." }} {...props} />);
    expect(toggle("The goal").getAttribute("aria-expanded")).toBe("false");
    expect(toggle("The goal").textContent).toContain("Book a visit.");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps a refused part open with its words, and says why inside it", () => {
    const props = { script: SCRIPT, leaveOut: CANVAS, steps: false, onSave: () => {}, onClose: () => {} };
    const { rerender } = render(<ScriptPartsEditor {...props} />);
    fireEvent.click(toggle("The goal"));
    fireEvent.change(screen.getByRole("textbox", { name: "The goal" }), { target: { value: "Book a visit." } });
    rerender(<ScriptPartsEditor {...props} saving />);
    rerender(<ScriptPartsEditor {...props} refusal={<p>Someone changed it.</p>} />);
    const panel = screen.getByRole("region", { name: /The goal/ });
    expect(within(panel).getByText("Someone changed it.")).toBeTruthy();
    expect((within(panel).getByRole("textbox", { name: "The goal" }) as HTMLTextAreaElement).value).toBe("Book a visit.");
  });

  it("tells its owner when a part opens, so a save sends the version it was opened on", () => {
    const onOpenPart = vi.fn();
    render(<ScriptPartsEditor script={SCRIPT} leaveOut={CANVAS} steps={false} onOpenPart={onOpenPart} onSave={() => {}} onClose={() => {}} />);
    expect(onOpenPart).not.toHaveBeenCalled();
    fireEvent.click(toggle("The goal"));
    expect(onOpenPart).toHaveBeenCalledTimes(1);
  });

  it("offers Pip's rewrite of the open part", () => {
    const onGenerate = vi.fn();
    render(
      <ScriptPartsEditor
        script={SCRIPT}
        leaveOut={CANVAS}
        steps={false}
        generatePart={{ languages: [{ tag: "te-IN", name: "Telugu" }], initial: "te-IN", onGenerate }}
        onSave={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: /^Generate/ })).toBeNull();
    fireEvent.click(toggle("The goal"));
    const panel = screen.getByRole("region", { name: /The goal/ });
    fireEvent.click(within(panel).getByRole("button", { name: "Write The goal in Telugu" }));
    expect(onGenerate).toHaveBeenCalledWith("goal", "te-IN");

    // Enter that only picks a word in a Telugu keyboard asks Pip nothing.
    onGenerate.mockClear();
    fireEvent.click(within(panel).getByRole("button", { name: "Ask Pip to change The goal" }));
    const ask = within(panel).getByLabelText("What should Pip change in The goal?");
    fireEvent.change(ask, { target: { value: "warmer" } });
    fireEvent.keyDown(ask, { key: "Enter", isComposing: true });
    expect(onGenerate).not.toHaveBeenCalled();
    fireEvent.keyDown(ask, { key: "Enter" });
    expect(onGenerate).toHaveBeenCalledWith("goal", "te-IN", "warmer");
  });

  // Every part holding something, so that none is left out of the list for being empty.
  const FULL: CallScript = {
    ...SCRIPT,
    step_outcomes: [{ step: 1, outcome: "They said yes." }],
    example_exchange: [{ speaker: "agent", text: "Hello." }],
  };

  it.each(PARTS.filter((part) => !part.noWords))("asks Pip for “$label” by its key", ({ key, label }) => {
    const onGenerate = vi.fn();
    const generatePart = { languages: [{ tag: "te-IN", name: "Telugu" }], initial: "te-IN", onGenerate };
    render(<ScriptPartsEditor script={FULL} steps={false} generatePart={generatePart} onSave={() => {}} onClose={() => {}} />);
    fireEvent.click(document.getElementById(`script-part-part-${key}-toggle`)!);
    fireEvent.click(screen.getByRole("button", { name: `Write ${label} in Telugu` }));
    expect(onGenerate).toHaveBeenLastCalledWith(key, "te-IN");
    fireEvent.click(screen.getByRole("button", { name: `Ask Pip to change ${label}` }));
    fireEvent.change(screen.getByLabelText(`What should Pip change in ${label}?`), { target: { value: "shorter" } });
    fireEvent.click(screen.getByRole("button", { name: "Rewrite" }));
    expect(onGenerate).toHaveBeenLastCalledWith(key, "te-IN", "shorter");
  });

  it("asks Pip for a step by its id, whatever it is called", () => {
    const onGenerate = vi.fn();
    const generatePart = { languages: [{ tag: "hi-IN", name: "Hindi" }], initial: "hi-IN", onGenerate };
    render(<ScriptPartsEditor script={FULL} generatePart={generatePart} onSave={() => {}} onClose={() => {}} />);
    fireEvent.click(toggle("1. Greet"));
    fireEvent.click(screen.getByRole("button", { name: "Write Greet in Hindi" }));
    expect(onGenerate).toHaveBeenCalledWith("stages.greet", "hi-IN");
  });

  it("offers no rewrite of a choice that holds no words", () => {
    const generatePart = { languages: [{ tag: "te-IN", name: "Telugu" }], initial: "te-IN", onGenerate: vi.fn() };
    render(<ScriptPartsEditor script={FULL} steps={false} generatePart={generatePart} onSave={() => {}} onClose={() => {}} />);
    fireEvent.click(toggle("Stick to the steps"));
    expect(screen.getByRole("radio", { name: "Closely" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Ask Pip|^Write /u })).toBeNull();
  });

  const SAID_IN = " The agent says them in the caller's language.";
  it.each([
    ["Telugu", "Write the answers in Telugu, in its own letters.", SAID_IN],
    ["Hindi", "Write the answers in Hindi, in its own letters.", SAID_IN],
    ["Tamil", "Write the answers in Tamil, in its own letters.", SAID_IN],
    ["English", "Write the answers in English.", ""],
    [undefined, "Write the answers in your callers' language, in its own letters.", SAID_IN],
  ])("asks for the answers in the language the script checks hold them to: %s", (language, answers, saidIn) => {
    render(<ScriptPartsEditor script={FULL} steps={false} language={language} onSave={() => {}} onClose={() => {}} />);
    fireEvent.click(toggle("If they say no or not now"));
    expect(screen.getByText(answers)).toBeTruthy();
    fireEvent.click(toggle("Quick facts"));
    expect(screen.getByText(`Write the answers in plain English.${saidIn}`)).toBeTruthy();
  });

  describe("after a part is saved", () => {
    const into = vi.fn();
    const top = (at: number) =>
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: at, bottom: at, height: 0 } as DOMRect);
    const save = () => {
      const props = { leaveOut: CANVAS, steps: false, onSave: () => {}, onClose: () => {} };
      const { rerender } = render(<ScriptPartsEditor script={SCRIPT} {...props} />);
      fireEvent.click(toggle("The goal"));
      fireEvent.change(screen.getByRole("textbox", { name: "The goal" }), { target: { value: "Book a visit." } });
      rerender(<ScriptPartsEditor script={SCRIPT} {...props} saving />);
      rerender(<ScriptPartsEditor script={{ ...SCRIPT, goal: "Book a visit." }} {...props} />);
    };

    beforeEach(() => {
      into.mockClear();
      HTMLElement.prototype.scrollIntoView = into;
    });
    afterEach(() => vi.restoreAllMocks());

    it("brings back a row that a long part had pushed off the top", async () => {
      top(-600);
      save();
      await waitFor(() => expect(into.mock.contexts).toContain(toggle("The goal")));
      expect(document.activeElement).toBe(toggle("The goal"));
    });

    it("leaves the page alone where the row is on screen", async () => {
      top(200);
      save();
      await waitFor(() => expect(document.activeElement).toBe(toggle("The goal")));
      expect(into.mock.contexts).not.toContain(toggle("The goal"));
    });
  });

  it("leaves out an emptied outcome, which the server would refuse the whole script for", () => {
    const onSave = vi.fn();
    const outcomes = [{ step: 1, outcome: "They said yes." }, { step: 2, outcome: "A day is set." }];
    render(<ScriptPartsEditor script={{ ...SCRIPT, step_outcomes: outcomes }} leaveOut={CANVAS} steps={false} onSave={onSave} onClose={() => {}} />);
    fireEvent.click(toggle("What each step must reach"));
    fireEvent.change(screen.getByLabelText("Step 1 is done when"), { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Save What each step must reach" }));
    expect(onSave.mock.calls[0]?.[0].step_outcomes).toEqual([outcomes[1]]);
  });

  it("calls a step's description spoken only where it is", () => {
    const step = { ...SCRIPT.stages![0]!, mode: "say" as const };
    const { rerender } = render(<ScriptPartsEditor script={{ ...SCRIPT, stages: [step] }} leaveOut={CANVAS} onSave={() => {}} onClose={() => {}} />);
    fireEvent.click(toggle("Greet"));
    expect(screen.getByLabelText("What it says, word for word")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel Greet" }));
    // A reply on a call flow says the line it holds, never its description.
    rerender(<ScriptPartsEditor script={{ ...SCRIPT, stages: [{ ...step, step: 1 }] }} leaveOut={CANVAS} onSave={() => {}} onClose={() => {}} />);
    fireEvent.click(toggle("Greet"));
    expect(screen.getByLabelText("What it does here")).toBeTruthy();
  });
});
