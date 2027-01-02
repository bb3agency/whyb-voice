/** As words up to nine, which is how a sentence counts people. */
const FEW = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

/** What Pip does once a draft is written: it is rehearsed on made-up callers before it is shown. */
export function tryingOn(callers: number): string {
  return `Pip is trying it on ${FEW[callers] ?? callers} ${callers === 1 ? "caller" : "callers"}.`;
}
