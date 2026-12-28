/**
 * The assistant's answer, rendered — bold, bullets, numbered steps and inline code.
 *
 * WHY THIS EXISTS. `prompt.py` tells the model to answer in plain sentences and not to
 * emit "markdown headings, no bullet-point walls". Models comply with that most of the
 * time and not always, and a question like "list every action you can perform" is exactly
 * the shape that makes one reach for a list whatever the prompt says. Rendered through
 * `whitespace-pre-wrap` the result reached the client as literal `**Features:**` and `*`
 * bullets — the assistant visibly failing to format its own answer, on the one screen
 * whose job is to look competent.
 *
 * WHY NOT A LIBRARY. `react-markdown` and friends bring a parser, a plugin chain and a
 * sanitiser to render four constructs, and hard rule 9 makes every new dependency in this
 * tree something to justify rather than assume. This builds React ELEMENTS from the text,
 * so there is no `dangerouslySetInnerHTML`, no HTML parsing, and nothing a model could
 * emit — a `<script>` tag, an `onerror=`, a `javascript:` URL — is anything but literal
 * characters in a text node. That is a smaller attack surface than a sanitiser, not a
 * bigger one, because there is no path from text to markup at all.
 *
 * WHY NOT MORE MARKDOWN. A pipe table is drawn, because its raw signs cannot be read.
 * Links, images and raw HTML are deliberately NOT supported and render as their literal characters. A link would let a model put a
 * clickable destination in front of a client — and the one thing this assistant must not
 * do is hand somebody a URL it invented (`prompt.py`'s "do not fabricate a FACT"). The
 * subset here is what makes a list readable and nothing that navigates.
 *
 * IT RUNS ON PARTIAL TEXT. The same component renders the streaming buffer, so it is
 * called on every chunk with a string that may end mid-construct. An unterminated `**`
 * therefore renders as literal asterisks rather than swallowing the rest of the answer —
 * the alternative is text that flickers between bold and not as tokens arrive.
 */

import { memo, useEffect, useRef, type ReactNode } from "react";

import { ScrollRegion } from "@/components/ui";
import { blocks, type Block } from "@/lib/copilot/answerBlocks";
import { scriptLang } from "@/lib/languageNames";

/** Bold, then inline code. Ordered so a `**` inside backticks stays literal. */
const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;

function inline(text: string, keyPrefix: string): ReactNode[] {
  return text.split(INLINE).map((piece, i) => {
    const key = `${keyPrefix}-${i}`;
    if (piece.startsWith("**") && piece.endsWith("**") && piece.length > 4) {
      return (
        <strong key={key} className="font-semibold">
          {piece.slice(2, -2)}
        </strong>
      );
    }
    if (piece.startsWith("`") && piece.endsWith("`") && piece.length > 2) {
      return (
        <code key={key} className="rounded bg-black/5 px-1 py-0.5 text-[0.9em] dark:bg-white/10">
          {piece.slice(1, -1)}
        </code>
      );
    }
    return <span key={key}>{piece}</span>;
  });
}

/**
 * Render one assistant answer.
 *
 * A `<div>` and not a `<p>`: the answer can contain a `<ul>`, and a list inside a
 * paragraph is invalid HTML that React will not warn about but the browser silently
 * restructures — which moves the list out of the styled container.
 */
export const AnswerText = memo(function AnswerText({
  text,
  className,
  reveal = false,
}: {
  text: string;
  className?: string;
  /** Fade each block in the first time it is seen (the answer arriving); see `useReveal`. */
  reveal?: boolean;
}) {
  const list = blocks(text);
  const revealClass = useReveal(list, reveal);
  const arrivals = useArrivals(reveal);
  return (
    <div className={className}>
      {list.map((block, i) => {
        const cls = revealClass(i);
        if (block.kind === "lead") {
          return (
            <p key={i} lang={scriptLang(block.text)} className={`mt-2 font-semibold text-ink first:mt-0 ${cls}`} style={delay(cls, i)}>
              {block.text}
            </p>
          );
        }
        if (block.kind === "bullets") {
          return (
            <ul key={i} className={`mt-1 list-disc space-y-1 pl-5 text-ink first:mt-0 ${cls}`} style={delay(cls, i)}>
              {block.items.map((item, j) => (
                <li key={j} lang={scriptLang(item)} className={arrivals.item(i, j, block.items.length)}>
                  {inline(item, `${i}-${j}`)}
                </li>
              ))}
            </ul>
          );
        }
        if (block.kind === "steps") {
          return (
            <ol key={i} className={`mt-1 list-decimal space-y-1 pl-5 text-ink first:mt-0 ${cls}`} style={delay(cls, i)}>
              {block.items.map((item, j) => (
                <li key={j} lang={scriptLang(item)} className={arrivals.item(i, j, block.items.length)}>
                  {inline(item, `${i}-${j}`)}
                </li>
              ))}
            </ol>
          );
        }
        if (block.kind === "table") {
          const [head = [], ...body] = block.rows;
          return (
            <ScrollRegion key={i} label="Table" className={`mt-2 first:mt-0 ${cls}`} style={delay(cls, i)}>
              <table className="w-full text-left tabular-nums text-ink">
                <thead>
                  <tr>
                    {head.map((cell, j) => (
                      <th key={j} scope="col" className="py-1 pr-4 align-bottom font-semibold">
                        {inline(cell, `${i}-h-${j}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line border-t border-line">
                  {body.map((row, r) => (
                    <tr key={r}>
                      {row.map((cell, j) => {
                        const Cell = j === 0 ? "th" : "td";
                        return (
                          <Cell key={j} scope={j === 0 ? "row" : undefined} className="py-1 pr-4 text-left align-top font-normal">
                            {inline(cell, `${i}-${r}-${j}`)}
                          </Cell>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
          );
        }
        return (
          <p key={i} lang={scriptLang(block.lines.join(" "))} className={`mt-2 whitespace-pre-wrap text-ink first:mt-0 ${cls}`} style={delay(cls, i)}>
            {arrivals.text(i, block.lines.join("\n")).map((piece, j) => (
              <span key={j} className={piece.arrived ? "answer-reveal-text" : undefined}>
                {inline(piece.text, `${i}-${j}`)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
});

/**
 * THE ANSWER ARRIVING, AS A QUIET FADE (founder, REDESIGN-2; motion dial 2).
 *
 * Block by block — a paragraph, a list — rather than word by word: an answer arrives in
 * whole sentences, so a per-word stagger would hold back text that is already here, and a
 * typewriter caret is theatre. Each new block fades in over 200 ms with a 2px blur and lift
 * (`.answer-reveal` in globals.css), later blocks of the same arrival 60 ms apart, capped so
 * the whole answer is readable within about half a second. Reduced motion shows it at once
 * (the CSS turns the animation off).
 *
 * ONCE PER BLOCK, EVER. The streaming buffer and the finished turn are two components, so
 * the finished answer mounts again the moment the stream ends; a block whose text was
 * already shown is recorded in `SHOWN` and does not fade a second time. Whether a block
 * animates is decided when its index is first rendered and never changes afterwards,
 * because toggling the class on a mounted element would restart the animation.
 */
const SHOWN = new Set<string>();
const SHOWN_CAP = 400;

function signature(block: Block): string {
  return JSON.stringify(block);
}

function useReveal(list: Block[], reveal: boolean): (index: number) => string {
  const decided = useRef(new Map<number, boolean>());
  if (reveal) {
    for (let i = 0; i < list.length; i += 1) {
      if (!decided.current.has(i)) decided.current.set(i, !SHOWN.has(signature(list[i]!)));
    }
  }
  useEffect(() => {
    if (!reveal) return;
    if (SHOWN.size > SHOWN_CAP) SHOWN.clear();
    for (const block of list) SHOWN.add(signature(block));
  });
  return (index) => (reveal && decided.current.get(index) ? "answer-reveal" : "");
}

/**
 * WHAT ARRIVES INTO A BLOCK ALREADY ON SCREEN fades in too, and only it. The answer comes a
 * sentence or a list line at a time (`apps/api/copilot/live_answer.py`), so a paragraph grows
 * under the reader's eye: the words already there keep their DOM nodes and never move or fade
 * again, and the new ones come in with a plain 160 ms fade, no lift, so the line they join does
 * not shimmy. Off under reduced motion (the CSS).
 */
function useArrivals(reveal: boolean) {
  const texts = useRef(new Map<number, { text: string; cuts: number[] }>());
  const lists = useRef(new Map<number, number>());
  return {
    /** A paragraph cut where each arrival began; one piece when nothing has arrived into it. */
    text(index: number, text: string): { text: string; arrived: boolean }[] {
      const whole = [{ text, arrived: false }];
      if (!reveal) return whole;
      const seen = texts.current.get(index);
      if (seen === undefined || !text.startsWith(seen.text)) {
        texts.current.set(index, { text, cuts: [] });
        return whole;
      }
      if (text.length > seen.text.length) {
        seen.cuts.push(seen.text.length);
        seen.text = text;
      }
      const ends = [...seen.cuts, text.length];
      const pieces = ends.map((end, i) => ({ text: text.slice(ends[i - 1] ?? 0, end), arrived: i > 0 }));
      // Bold or code that opens in one piece and closes in the next is only readable whole.
      return pieces.every((piece) => piece.text.split("**").length % 2 === 1 && piece.text.split("`").length % 2 === 1)
        ? pieces
        : whole;
    },
    /** The class of one list line: a fade for a line that joined a list already on screen. */
    item(index: number, line: number, count: number): string | undefined {
      if (!reveal) return undefined;
      const first = lists.current.get(index) ?? count;
      lists.current.set(index, first);
      return line >= first ? "answer-reveal" : undefined;
    },
  };
}

/** Later blocks of one arrival start a little after earlier ones, never more than 240 ms. */
function delay(cls: string, index: number): { animationDelay: string } | undefined {
  return cls ? { animationDelay: `${Math.min(index * 60, 240)}ms` } : undefined;
}
