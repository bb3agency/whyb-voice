"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, Sparkles } from "lucide-react";

import { ActionButton, useActionFeedback, useAsyncAction } from "@/components/arc/feedback";
import { Panel } from "@/components/console/panel";
import { ANY_LENGTH_LABEL, SECONDARY_BUTTON } from "@/components/ui";
import { hearLine, useSuggest, type Review, type ReviewItem } from "@/lib/api/speaking";

import { HEAR_MAX, isInstruction, smallPrice, wordsToHear } from "../describe";

/** Clips already paid for in this visit, by language and words. */
const clips = new Map<string, Blob>();

/**
 * The two paid helps, each run only when pressed, with its price said first: hear the words in a
 * voice agents use, and ask our AI for other ways to say them (`Offers`). Either is simply not
 * here when its key is not set up, or when there is nothing an agent would say.
 */
export function Helps({
  review,
  item,
  words,
  onOffers,
}: {
  review: Review;
  item: ReviewItem;
  /** What is being typed, heard in place of the item's own words; null while nothing is. */
  words: string | null;
  onOffers: (offers: readonly string[]) => void;
}) {
  const suggest = useSuggest(review.language);
  const asking = useActionFeedback(suggest, { errorDisplay: "inline" });
  const text = words ?? wordsToHear(item);
  const hear = useHear(review.language, text ?? "");
  const told = useRef(onOffers);
  told.current = onOffers;
  const answer = suggest.data;
  useEffect(() => {
    if (answer) told.current(answer.suggestions);
  }, [answer]);
  const canHear = review.hear !== null && item.kind !== "register" && text !== null && text !== "" && !isInstruction(text) && text.length <= HEAR_MAX;
  const value = item.value ?? item.before;
  const canSuggest =
    review.suggest !== null &&
    (item.kind === "line" || item.kind === "opening" || item.kind === "filler" || (item.kind === "swap" && !isInstruction(value?.spoken)));
  if (!canHear && !canSuggest) return null;
  const prices = [
    canHear && review.hear ? `${smallPrice(Number(review.hear.inr_per_character) * (text ?? "").length)} once to hear` : null,
    canSuggest && review.suggest ? `${smallPrice(Number(review.suggest.about_inr))} to suggest` : null,
  ].filter(Boolean);
  const failed =
    asking.error != null
      ? `No suggestions this time. ${reason(asking.error)}`
      : hear.error != null
        ? `Could not play it. ${reason(hear.error)}`
        : null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {canHear ? (
        <ActionButton variant="secondary" status={hear.status} onClick={hear.press}>
          {hear.playing ? <Pause aria-hidden className="size-4" /> : <Play aria-hidden className="size-4" />}
          {hear.playing ? "Stop" : "Hear it"}
        </ActionButton>
      ) : null}
      {canSuggest ? (
        <ActionButton
          variant="secondary"
          status={asking.status === "success" ? "idle" : asking.status}
          pendingLabel="Thinking…"
          onClick={() => asking.run({ kind: item.kind, key: item.key })}
        >
          <Sparkles aria-hidden className="size-4" /> Suggest
        </ActionButton>
      ) : null}
      {/* In the prices' place, so what went wrong stands beside its button and moves nothing. */}
      {failed ? (
        <p role="alert" className="min-w-0 basis-48 text-meta text-danger sm:flex-1">
          {failed}
        </p>
      ) : (
        <p className="text-meta text-ink-muted">{prices.join(", ")}.</p>
      )}
    </div>
  );
}

const reason = (error: unknown) =>
  error instanceof Error && error.message.trim() ? error.message : "Try again in a moment.";

/**
 * What our AI offered, under the card, so its buttons stay where the hand is. A pick opens in the
 * editing box as if it had been typed; nothing is saved until the reviewer saves it.
 */
export function Offers({
  offers,
  language,
  onPick,
}: {
  offers: readonly string[];
  language: string;
  onPick: (words: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // In braces: Chrome's scrollIntoView returns a promise, which React would call as a clean-up.
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "nearest" });
  }, [offers]);
  return (
    <div ref={box} className="scroll-my-4" role="status">
      <Panel className="space-y-2">
        <p className="text-meta text-ink-muted">
          {offers.length > 0
            ? "From AI. Pick one to edit it; nothing is saved yet."
            : "AI found no better way to say it."}
        </p>
        {offers.length > 0 ? (
          <div className="flex flex-col items-start gap-2">
            {offers.map((offer) => (
              <button
                key={offer}
                type="button"
                lang={language}
                onClick={() => onPick(offer)}
                className={`${SECONDARY_BUTTON} ${ANY_LENGTH_LABEL} justify-start! text-left text-[1.125rem]! leading-[1.6]`}
              >
                {offer}
              </button>
            ))}
          </div>
        ) : null}
      </Panel>
    </div>
  );
}

/** One line played aloud, fetched once. Silent when the words change or the item goes: the sound
 *  is of what is on screen. */
function useHear(language: string, text: string) {
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const stop = () => {
    audio.current?.pause();
    if (audio.current) URL.revokeObjectURL(audio.current.src);
    audio.current = null;
    setPlaying(false);
  };
  useEffect(() => stop, [text]);

  const hear = useAsyncAction(
    async () => {
      const key = `${language}\n${text}`;
      const clip = clips.get(key) ?? (await hearLine(language, text));
      clips.set(key, clip);
      const sound = new Audio(URL.createObjectURL(clip));
      audio.current = sound;
      sound.addEventListener("ended", stop);
      await sound.play();
      setPlaying(true);
    },
    { errorDisplay: "inline" },
  );
  return {
    playing,
    status: hear.status === "success" ? ("idle" as const) : hear.status,
    error: hear.error,
    press: () => (playing ? stop() : hear.run()),
  };
}
