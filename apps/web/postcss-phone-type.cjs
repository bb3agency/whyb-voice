/**
 * Makes every text size on a phone smaller by `--type-trim` (globals.css sets it, 2px under 640px).
 *
 * Done on the finished stylesheet and not on the type tokens, because a third of the sizes are
 * written where they are used (`text-[13px]`, `clamp(...)`): changing tokens would leave those
 * behind, and every new screen would have to remember a phone size of its own.
 *
 * - Nothing goes under 11px, and what is already smaller stays as it is.
 * - A size that follows its parent (`inherit`, `em`, `%`) is left: the parent is already trimmed.
 * - The 16px floor of a typing box is left: Safari on an iPhone zooms the page into anything less.
 */
const SMALLEST = "11px";
const FOLLOWS = /^(?:inherit|initial|unset|revert|revert-layer|smaller|larger|0|[\d.]+(?:em|%))$/;
const TYPING_BOX = /^max\(\s*16px\b/;

const trimmed = (size) => `max(min(${SMALLEST}, ${size}), calc(${size} - var(--type-trim, 0px)))`;

const plugin = () => ({
  postcssPlugin: "phone-type",
  OnceExit(root) {
    root.walkDecls("font-size", (size) => {
      const value = size.value.trim();
      if (FOLLOWS.test(value) || TYPING_BOX.test(value)) return;
      size.value = trimmed(value);
    });
  },
});
plugin.postcss = true;

module.exports = plugin;
