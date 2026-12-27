/**
 * Who said it, in one word.
 *
 * `speaker` is a two-value union in the generated types, but it is a string the SERVER
 * chose at runtime, so it is read with `lookup` and falls back VISIBLY: an unrecognised
 * speaker keeps its turn on screen with its own name printed, because a transcript line we
 * cannot attribute is the last thing that should silently vanish.
 */
import { say } from "@/lib/words/say";

export const SPEAKERS: Record<string, { label: string }> = {
  agent: { get label() { return say("Agent"); } },
  caller: { get label() { return say("Caller"); } },
  phone_company: { get label() { return say("Phone company"); } },
};
