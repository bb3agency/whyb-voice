import { minuteRate, voiceNotOffered, type PublicRateCard } from "@/lib/api/rateCard";
import { formatINRExact } from "@/lib/numberDisplay";

/**
 * What starting costs, beside the button that starts it. Both halves are the server's: whether
 * accounts open online is a console switch (`self_serve_signup`), and the price is the live
 * card's cheaper voice. Either one unread is left out, never guessed. No card is asked for
 * anywhere in signing up (`signup/business/BusinessForm.tsx`).
 */
export function TryLine({ open, rateCard, className = "" }: { open: boolean; rateCard: PublicRateCard | null; className?: string }) {
  const from =
    rateCard === null ? null : formatINRExact(minuteRate(rateCard, voiceNotOffered(rateCard) === "clear" ? "studio" : "clear"));
  if (!open && from === null) return null;
  return (
    <p data-try-line="" className={`text-base leading-6 text-pretty max-sm:text-balance text-ink-muted ${className}`}>
      {open ? "Free trial, no card needed." : null} {from === null ? null : `${open ? "Then from" : "From"} ${from} a minute.`}
    </p>
  );
}
