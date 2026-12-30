/** Under a box that teaches agents an answer: it is kept as a fact in Knowledge, and said on calls in the caller's language. */
export const ANSWER_HOW = "English is fine. Agents say it in the caller's language.";

/** Before it, where only a caller's words asked: those are never kept, so "Yes, till eight" would
 *  tell the agents nothing. */
export const ANSWER_ALONE = "Agents get your answer without the question, so write it whole.";
