/**
 * WHO TALKED MORE on a call (W8.4), from the transcript's own lines: each side's share of
 * the words said. Words rather than seconds because the voice platform times a line only
 * roughly and a caller's line often not at all (`TranscriptTurnOut.start_ms`), so a share
 * of time would be a guess; a share of words is what the transcript shows. The phone company's
 * message before anybody spoke is neither side's.
 */

export interface TalkShare {
  /** Whole percent, the two summing to 100. */
  agent: number;
  caller: number;
}

function words(text: string): number {
  return text.trim() === "" ? 0 : text.trim().split(/\s+/u).length;
}

/** Each side's share of the words, or null when nobody said anything. */
export function talkShare(turns: readonly { speaker: string; text: string; phone_company?: boolean }[]): TalkShare | null {
  let agent = 0;
  let caller = 0;
  for (const turn of turns) {
    if (turn.phone_company) continue;
    if (turn.speaker === "agent") agent += words(turn.text);
    else if (turn.speaker === "caller") caller += words(turn.text);
  }
  const total = agent + caller;
  if (total === 0) return null;
  // Somebody who spoke at all has at least 1%, so neither side reads as silent that was not.
  const agentShare = Math.min(caller > 0 ? 99 : 100, Math.max(agent > 0 ? 1 : 0, Math.round((agent / total) * 100)));
  return { agent: agentShare, caller: 100 - agentShare };
}
