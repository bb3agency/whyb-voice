"""The Latin part of our two typefaces, for the browser to fetch instead of the whole files.

A page of ours needs about a third of what each file holds; the rest (other Latin alphabets,
Greek, Cyrillic, drawing characters) stays in the whole file, which `src/app/layout.tsx` names
for those characters alone. Outlines, spacing and the features a browser applies by itself are
kept as they are, so nothing looks different.

    uvx --with brotli --from fonttools==4.60.1 python apps/web/scripts/latin-fonts.py

It prints the `unicode-range` the whole files are named for in the layout.
"""

from pathlib import Path

from fontTools import subset  # type: ignore[import-untyped]
from fontTools.ttLib import TTFont  # type: ignore[import-untyped]

FONTS = Path(__file__).resolve().parent.parent / "src" / "fonts"
FACES = ("Nilo-Regular", "Nilo-SemiBold", "JetBrainsMono-Regular", "JetBrainsMono-Medium")

# Google Fonts' own "latin" range, with the rupee sign and the arrows our pages use.
LATIN = [
    (0x0000, 0x00FF), (0x0131, 0x0131), (0x0152, 0x0153), (0x02BB, 0x02BC), (0x02C6, 0x02C6),
    (0x02DA, 0x02DA), (0x02DC, 0x02DC), (0x2000, 0x206F), (0x20AC, 0x20AC), (0x20B9, 0x20B9),
    (0x2122, 0x2122), (0x2190, 0x2193), (0x2212, 0x2212), (0x2215, 0x2215), (0xFEFF, 0xFEFF),
    (0xFFFD, 0xFFFD),
]  # fmt: skip


def spelled(ranges: list[tuple[int, int]]) -> str:
    return ", ".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in ranges)


def together(codes: list[int]) -> list[tuple[int, int]]:
    out: list[tuple[int, int]] = []
    for code in sorted(codes):
        if out and code == out[-1][1] + 1:
            out[-1] = (out[-1][0], code)
        else:
            out.append((code, code))
    return out


def main() -> None:
    wanted = [code for a, b in LATIN for code in range(a, b + 1)]
    for face in FACES:
        # The bounds stay the whole file's: a browser sizes a text box that has no width of its own
        # by them, and with the cut part's the box for a person's name was a tenth narrower.
        font = TTFont(FONTS / f"{face}.woff2", recalcBBoxes=False)
        others = together([code for code in font.getBestCmap() if code not in wanted])
        options = subset.Options(flavor="woff2", notdef_outline=True)
        options.drop_tables += ["FFTM"]
        cut = subset.Subsetter(options)
        cut.populate(unicodes=wanted)
        cut.subset(font)
        font.flavor = "woff2"
        target = FONTS / f"{face}-latin.woff2"
        font.save(target)
        print(f"{target.name}: {target.stat().st_size} bytes; the whole file is for")
        print(spelled(others))


if __name__ == "__main__":
    main()
