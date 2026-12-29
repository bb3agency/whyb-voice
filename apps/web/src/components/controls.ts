/*
 * FORM AND BUTTON CLASSES, once.
 *
 * These were written in `/c/[slug]/campaigns` when it was the console's only real form,
 * with a note saying they belonged here "the moment a second screen needs them". Four
 * more arrived — signup, the onboarding wizard, the ops controls and the compliance
 * screens — and each copied them VERBATIM, which is the good outcome of that note and
 * also the last moment to act on it: five identical string literals stay identical only
 * until someone improves one.
 *
 * Exported as class strings rather than as `<Input>` / `<Button>` components because
 * the call sites differ in everything except appearance — `<input>`, `<select>`,
 * `<textarea>`, `<button>`, `<label>`, and one `<a>` styled as a button. A component
 * would have to re-expose every native prop of five elements to earn its place.
 * shadcn/ui, which `ui.tsx`'s own header says arrives with the design pass, is the
 * eventual answer; this is the honest interim and it costs one import.
 */
/*
 * `touch:min-h-11` on every control below, and the reason it is here rather than at the
 * call sites: 44px is the Apple HIG / WCAG 2.5.5 (AAA) target, WCAG 2.2 AA's 2.5.8 asks
 * 24px, and the measured console sat at 26–36px — passing AA, failing the finger. The
 * `touch` variant (globals.css) keys on `pointer: coarse`, so the desktop console's
 * density is untouched; only a device actually driven by a finger gets the taller box.
 *
 * `min-h-*`, never `h-*`: these controls wrap onto two lines with long Telugu or Hindi
 * labels, and a fixed height would clip the second line rather than grow.
 *
 * `FIELD` skips the raise on a `<textarea>`: the `touch:` rule is a media-query rule emitted
 * after the plain utilities, so it beat a call site's own `min-h-36` / `min-h-72` and a phone
 * showed a long text box two lines tall. A textarea is already taller than 44px at its
 * default two rows; a one-row one (`rows={1}`) adds `touch:min-h-11` itself.
 *
 * `[:where(&)]:mt-1` is the gap under a label at no specificity, so a call site's `mt-0` wins.
 *
 * The `min-h` is an input's own height (a line, the padding, the border). A browser draws a
 * `<select>` at its own line height, 5px shorter, so the two sat out of line side by side.
 */
export const FIELD =
  "[:where(&)]:mt-1 [:where(&)]:block w-full rounded-md border border-line bg-surface px-3 py-1.5 text-sm [&:not(textarea)]:min-h-[calc(var(--text-sm)*var(--text-sm--line-height)+0.75rem+2px)] text-ink placeholder:text-ink-faint touch:[&:not(textarea)]:min-h-11 transition-[border-color] duration-(--duration-fast) ease-out focus:border-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/25 aria-[invalid=true]:border-danger disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink-faint";
/**
 * The same control for a FLEX ROW, where `FIELD`'s `w-full` would be wrong.
 *
 * `min-w-0 max-w-full` instead: an <input> with no width utility sizes to its `size`
 * attribute (~20 characters), which at the 16px this repo gives touch devices is ~256px
 * — 2px wider than the 254px card it sits in at 320px, so it painted across the border.
 * A CAP rather than `w-full` because these sit in flex rows where a forced full width
 * would restyle the desktop console; `min-w-0` because a flex item will not otherwise
 * shrink below its own min-content.
 *
 * Hoisted from `do-not-call` and `messaging-consent`, which each carried the
 * byte-identical trio under the SAME NAME as this module's `FIELD` — shadowing that made
 * any future edit here silently not reach them (ux-audit MC-2).
 */
export const FIELD_INLINE =
  "rounded-md border border-line bg-surface px-3 py-1.5 text-sm min-h-[calc(var(--text-sm)*var(--text-sm--line-height)+0.75rem+2px)] text-ink placeholder:text-ink-faint min-w-0 max-w-full touch:min-h-11 transition-[border-color] duration-(--duration-fast) ease-out focus:border-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/25 aria-[invalid=true]:border-danger disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink-faint";
/** `FIELD_INLINE` with room for a leading icon. */
export const FIELD_INLINE_ICON =
  "rounded-md border border-line bg-surface pl-8 pr-3 py-1.5 text-sm min-h-[calc(var(--text-sm)*var(--text-sm--line-height)+0.75rem+2px)] text-ink placeholder:text-ink-faint min-w-0 max-w-full touch:min-h-11 transition-[border-color] duration-(--duration-fast) ease-out focus:border-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/25 aria-[invalid=true]:border-danger disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink-faint";
/**
 * A FIELD WITH A FIXED PREFIX OR SUFFIX ("+91", "₹"): the frame is the wrapper, so border,
 * focus colour and focus ring are drawn ONCE, around prefix and input together, exactly as
 * `FIELD` draws them around a lone input. `FIELD_GROUP_INPUT` is the bare input inside it.
 *
 * Putting `FIELD` inside a ringed wrapper is the defect this replaces: the input kept its own
 * focus ring and border colour, which the wrapper's `overflow-hidden` clipped into a thick
 * green bar on its left edge, beside a second ring around the whole group.
 * `FIELD_GROUP_AFFIX` is the "+91" / "₹" cell, laid OVER the input's left padding and deaf to
 * the pointer, so a tap on the prefix lands in the field; give the input a left padding
 * wider than the affix (`pl-14` for "+91").
 */
export const FIELD_GROUP =
  "relative flex min-w-0 items-stretch overflow-hidden rounded-md border border-line bg-surface touch:min-h-[2.875rem] transition-[border-color,box-shadow] duration-(--duration-fast) ease-out focus-within:border-brand has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/25 has-[[aria-invalid=true]]:border-danger";
export const FIELD_GROUP_INPUT =
  "min-w-0 flex-1 border-0 bg-transparent py-1.5 pr-3 text-sm text-ink placeholder:text-ink-faint outline-none focus:outline-none focus-visible:outline-none";
export const FIELD_GROUP_AFFIX =
  "pointer-events-none absolute inset-y-0 left-0 flex select-none items-center border-r border-line bg-surface-muted px-3 text-sm text-ink-muted";
/**
 * `block` IS THE FIX FOR A BUG THAT LOOKED LIKE THREE DIFFERENT DESIGNS.
 *
 * Without it the label is INLINE, so it renders beside any field narrow enough to leave
 * room — and full-width fields wrapped it onto its own line. One form therefore showed
 * "Their email address" and "Their name" to the LEFT of their boxes and "Tier" above its
 * select, which reads as three deliberate decisions and was none: the labels behaved
 * differently because the FIELDS had different widths.
 *
 * Above the field, always. That is what every form in this product was already trying to
 * do, and it is the placement a person scanning a column of fields can follow.
 */
/** The size of a field's own small words: label, help and error alike. */
export const FIELD_NOTE = "text-(length:--field-note) leading-(--field-note-line)";
export const FIELD_LABEL = `block ${FIELD_NOTE} text-ink-muted`;
export const FIELD_HINT = `mt-1 block ${FIELD_NOTE} text-ink-faint`;
/**
 * The main action is INK (`bg-action`, navy, paper-coloured label), not green: in the
 * khata palette green means money, success and done, so a green button read as a status
 * rather than the thing to press (globals.css, `--action`). It darkens on hover, never
 * lightens. One per view. A screen that writes its own primary button instead of using
 * these constants is the drift these exist to end.
 */
// A filled button carries the bordered one's line, clear, so the two are one height side by side;
// switched off, both kinds are the same pale outline.
// `button-words` (globals.css) centres the label and keeps it on one line from `sm`.
// `[&:not(:disabled)]:hover` rather than `enabled:hover`: `:enabled` never matches an `<a>`,
// so these constants on a `<Link>` would have no hover state at all.
export const PRIMARY_BUTTON =
  "button-words inline-flex items-center justify-center gap-2 rounded-md border border-transparent shadow-(--button-primary-shadow) disabled:shadow-none [&:not(:disabled)]:active:shadow-none bg-action px-3 py-1.5 text-sm font-semibold text-on-action [&:not(:disabled)]:hover:bg-action-hover disabled:cursor-not-allowed disabled:border-line disabled:bg-ink/[0.04] disabled:text-ink-faint touch:min-h-11 touch:min-w-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 press";

/**
 * The primary button at HERO size — the one action a screen exists for.
 *
 * A third size rather than a `size` prop, because these are class strings and not
 * components (see the block above for why). It exists so a screen can express primacy
 * with size as well as position and colour, which is the whole of what "primary" means
 * visually — GOV.UK's Button guidance puts the rule the other way round and it is the
 * same rule: "Avoid using multiple default buttons on a single page. Having more than one
 * main call to action reduces their impact"
 * (github.com/alphagov/govuk-design-system `src/components/button/index.md`, read
 * 25 Aug 2026). One of these per screen. UX-DOCTRINE §4.
 */
export const PRIMARY_BUTTON_LG =
  "button-words inline-flex items-center justify-center gap-2 rounded-md border border-transparent shadow-(--button-primary-shadow) disabled:shadow-none [&:not(:disabled)]:active:shadow-none bg-action px-5 py-3 text-base font-semibold text-on-action [&:not(:disabled)]:hover:bg-action-hover disabled:cursor-not-allowed disabled:border-line disabled:bg-ink/[0.04] disabled:text-ink-faint touch:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 press";

/** Beside a button or text action class whose label holds a name a person typed: it can be of any
 *  length, so it wraps inside its column instead of staying on one line. */
export const ANY_LENGTH_LABEL = "shrink whitespace-normal [overflow-wrap:anywhere]";

/** The same buttons at the size an inline action wants. */
export const PRIMARY_BUTTON_SM =
  "button-words inline-flex items-center justify-center gap-1.5 rounded-md border border-transparent shadow-(--button-primary-shadow) disabled:shadow-none [&:not(:disabled)]:active:shadow-none bg-action px-3 py-1.5 min-h-(--button-sm-height) text-(length:--button-sm) leading-4 font-semibold text-on-action [&:not(:disabled)]:hover:bg-action-hover disabled:cursor-not-allowed disabled:border-line disabled:bg-ink/[0.04] disabled:text-ink-faint touch:min-h-11 touch:min-w-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 press";
export const SECONDARY_BUTTON_SM =
  "button-words inline-flex items-center justify-center gap-1.5 rounded-md border border-(--button-line) shadow-(--button-shadow) disabled:shadow-none [&:not(:disabled)]:active:shadow-none [&:not(:disabled)]:hover:border-(--button-line-hover) bg-surface px-3 py-1.5 min-h-(--button-sm-height) text-(length:--button-sm) leading-4 font-(--button-weight) text-ink [&:not(:disabled)]:hover:bg-ink/[0.05] disabled:cursor-not-allowed disabled:border-line disabled:bg-ink/[0.04] disabled:text-ink-faint dark:[&:not(:disabled)]:hover:bg-white/5 touch:min-h-11 touch:min-w-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 press";
// Both sizes label in ink: a muted label reads as disabled beside a primary button (D-771).
export const SECONDARY_BUTTON =
  "button-words inline-flex items-center justify-center gap-2 rounded-md border border-(--button-line) shadow-(--button-shadow) disabled:shadow-none [&:not(:disabled)]:active:shadow-none [&:not(:disabled)]:hover:border-(--button-line-hover) bg-surface px-3 py-1.5 text-sm font-(--button-weight) text-ink [&:not(:disabled)]:hover:bg-ink/[0.05] disabled:cursor-not-allowed disabled:border-line disabled:bg-ink/[0.04] disabled:text-ink-faint dark:[&:not(:disabled)]:hover:bg-white/5 touch:min-h-11 touch:min-w-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 press";
/**
 * The button that does something a person cannot undo.
 *
 * Rose, deliberately not `PRIMARY_BUTTON`: the control that stops every tenant's
 * dialling must not sit in the same visual class as "Create campaign". An operator's
 * eye should refuse to find it there.
 */
/**
 * A small icon-only control inside a row: remove, move up, move down. Ink-muted with a
 * hover tint, never a filled or bordered block, so a list of rows does not read as a
 * toolbar per row. Destructive red is for the confirmation, not for the row's ×. Always
 * give it an `aria-label` that names the row ("Remove amount").
 */
export const QUIET_ICON_BUTTON =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-ink/[0.05] hover:text-ink disabled:cursor-not-allowed disabled:text-ink-faint disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:h-11 touch:w-11";

export const DANGER_BUTTON =
  "button-words inline-flex items-center justify-center gap-2 rounded-md border border-transparent shadow-(--button-primary-shadow) disabled:shadow-none [&:not(:disabled)]:active:shadow-none bg-danger px-3 py-1.5 text-sm font-semibold text-white dark:text-app [&:not(:disabled)]:hover:bg-danger/90 disabled:cursor-not-allowed disabled:border-line disabled:bg-ink/[0.04] disabled:text-ink-faint touch:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-offset-2 press";

/**
 * A MODAL: a bottom sheet on a phone, a centred card from `sm`. Class strings rather than
 * a component for the reason the buttons above are: each modal keeps its own focus trap
 * and ids, and only the frame is shared.
 *
 * On a phone the card sits at the bottom edge, where the thumb is, at full width; it
 * scrolls inside itself (`max-h` in `dvh`, so the browser's own bars are allowed for)
 * instead of running off a short or landscape screen with its buttons out of reach, and
 * pads past the home indicator. The actions stack full width there, primary on top.
 */
export const MODAL_SCRIM =
  "scrim-enter fixed inset-0 z-modal flex items-end justify-center bg-ink/40 sm:items-center sm:p-4";
export const MODAL_PANEL =
  "modal-enter w-full max-w-md max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain rounded-t-2xl border border-line bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] shadow-overlay outline-none sm:max-h-[calc(100dvh-2rem)] sm:rounded-card sm:p-6";
export const MODAL_ACTIONS =
  "mt-5 flex flex-col-reverse gap-2 *:justify-center sm:flex-row sm:flex-wrap sm:justify-end";
