/**
 * The numbers a list offers, with the saved one among them. A `<select>` whose value is not in its
 * list draws the first choice as though it were chosen, so a limit of 15 set by us read as 5.
 */
export function withSaved(choices: readonly number[], saved: number): readonly number[] {
  return choices.includes(saved) ? choices : [...choices, saved].sort((a, b) => a - b);
}
