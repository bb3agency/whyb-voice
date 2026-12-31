/**
 * WHAT PEOPLE ANSWERED, READ FOR A CARD: which answer leads, what stands beside it, and how many said
 * anything at all. Every word and every count is the server's (`GET /v1/campaigns/{id}/results`); a
 * campaign asks what it likes, so nothing here knows a question or an answer.
 */

export type Answer = { key: string; label: string; count: number };

export type Standing = {
  /** People who gave one of the answers. */
  said: number;
  /** The answer most people gave, or two that share it. Empty when more do: then none leads. */
  leading: Answer[];
  /** The others somebody gave, most common first. */
  others: Answer[];
};

/** With more answers level at the top than this, none of them is the answer. */
const LEVEL_AT_MOST = 2;

/** Answers in the order the business wrote them, zero included; ties keep that order. */
export function standingOf(answers: readonly Answer[]): Standing {
  const given = answers.filter((answer) => answer.count > 0).sort((a, b) => b.count - a.count);
  const level = given.filter((answer) => answer.count === given[0]?.count);
  const leading = level.length <= LEVEL_AT_MOST ? level : [];
  return {
    said: given.reduce((sum, answer) => sum + answer.count, 0),
    leading,
    others: given.filter((answer) => !leading.includes(answer)),
  };
}

/** From how many people on the shares of a bar say something. */
export const ENOUGH_TO_COMPARE = 3;
