import { Chip, MaskedPhone, Waveform } from "@/components/marketing/home/mockups/kit";

/**
 * The `/why-whyb-voice` screen. Same kit and same honesty rules as the homepage mockups
 * (`home/mockups/kit.tsx`): console labels, made-up people, masked numbers, no figure that
 * could read as a result.
 */

/**
 * A busy hour — several calls live at once, each answered rather than queued. Rows are
 * the hero `CallCard`'s header line ("Live call", direction, language, timer).
 */
export function BusyHourMock() {
  const calls = [
    { tail: "123", lang: "Telugu", at: "02:41" },
    { tail: "457", lang: "Telugu", at: "01:18" },
    { tail: "802", lang: "Hindi", at: "00:52" },
    { tail: "316", lang: "English", at: "00:09" },
  ] as const;
  return (
    <span className="flex flex-col gap-1.5 rounded-2xl border border-line bg-surface p-3 sm:p-4">
      <span className="mb-1 flex items-center justify-between text-[13px]">
        <span className="font-semibold text-ink">Live calls</span>
        <span className="font-mono text-[13px] text-ink-muted">11:04 am</span>
      </span>
      {calls.map(({ tail, lang, at }, i) => (
        <span
          key={tail}
          className={`mk-rise mk-s${i + 1} flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-surface px-3 py-2`}
        >
          <span className="relative flex h-2 w-2 shrink-0">
            <span className="mk-ping absolute inline-flex h-full w-full rounded-full bg-brand-bright" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-brand-bright" />
          </span>
          <MaskedPhone tail={tail} />
          <span className="hidden lg:block">
            <Waveform live size="sm" bars={10} />
          </span>
          <Chip className="ml-auto">{lang}</Chip>
          <span className="w-10 shrink-0 text-right font-mono text-[13px] text-ink-muted max-sm:hidden">{at}</span>
        </span>
      ))}
    </span>
  );
}
