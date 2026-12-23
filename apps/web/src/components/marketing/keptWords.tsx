import { keptTogether } from "@/lib/marketing/content/fill";

/** Plain words whose hyphenated terms ("do-not-call", "mid-call") never break over two lines. */
export function KeptWords({ text }: { text: string }) {
  const pieces = keptTogether(text);
  if (pieces.length === 1) return text;
  return pieces.map((piece, index) =>
    index % 2 === 1 ? (
      <span key={index} className="whitespace-nowrap">
        {piece}
      </span>
    ) : (
      piece
    ),
  );
}
