import Link from "next/link";

import { Head, NAME, Section, TRAY, WORDS } from "./frame";
import { Tag } from "./mockups/kit";

/**
 * What an agent does while it is still talking, laid along one example call: the sound of the
 * call is the line, and each thing it does hangs where it happens. Every step is an action that
 * ships (`actions/models.ACTION_KINDS`), and its name leads to the page that says how it works
 * and what it will not do.
 */
const STEPS: readonly { at: string; name: string; words: string; result: string; mark: string; href: string }[] = [
  {
    at: "0:04",
    name: "Knows who is calling",
    words: "Finds the number in HubSpot or Zoho CRM.",
    result: "Ramesh Naidu",
    mark: "hubspot.png",
    href: "/integrations/hubspot",
  },
  {
    at: "0:31",
    name: "Books a time",
    words: "Offers open slots in your Google Calendar.",
    result: "Saturday, 11 am",
    mark: "google-calendar.svg",
    href: "/integrations/google-calendar",
  },
  {
    at: "0:52",
    name: "Sends the address",
    words: "On WhatsApp, after the caller says yes.",
    result: "Address sent",
    mark: "whatsapp.svg",
    href: "/integrations/whatsapp",
  },
  {
    at: "1:15",
    name: "Sends a payment link",
    words: "From your own Razorpay account.",
    result: "Advance link sent",
    mark: "razorpay.png",
    href: "/integrations/razorpay",
  },
  {
    at: "1:40",
    name: "Saves the lead",
    words: "A new row in your Google Sheet.",
    result: "Row added",
    mark: "google-sheets.svg",
    href: "/integrations/google-sheets",
  },
];

/** Where the leads it calls can come from. Each page says what the other side has to agree to. */
const SOURCES: readonly { name: string; href: string }[] = [
  { name: "Website forms", href: "/integrations/website-forms" },
  { name: "Facebook and Instagram ads", href: "/integrations/meta-lead-ads" },
  { name: "IndiaMART", href: "/integrations/indiamart" },
  { name: "Property portals", href: "/integrations/property-portals" },
  { name: "LeadSquared", href: "/integrations/leadsquared" },
  { name: "Your software", href: "/integrations/your-own-api" },
];

/** One stretch of the call's sound. Fixed heights, so the server and the browser draw the same. */
const SOUND = [30, 55, 80, 48, 92, 64, 36, 74, 100, 58, 42, 86, 66, 34, 52, 78, 44, 28] as const;

function Sound({ from }: { from: number }) {
  return (
    <svg aria-hidden viewBox="0 0 180 40" preserveAspectRatio="none" className="hidden h-10 w-full fill-brand lg:block">
      {SOUND.map((_, i) => {
        const height = (SOUND[(i + from * 5) % SOUND.length]! / 100) * 40;
        return <rect key={i} x={i * 10 + 3} y={(40 - height) / 2} width={4} height={height} rx={2} />;
      })}
    </svg>
  );
}

const LINK =
  "rounded-sm underline-offset-4 hover:text-brand-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:inline-block touch:py-2";

export function OnCall() {
  return (
    <Section id="on-call">
      <Head title="It gets things done on the call">One example call to a function hall. You choose what your agent may do.</Head>
      <div className="px-4 pb-6 sm:px-8 lg:px-3">
        <ol className={`${TRAY} grid grid-cols-1 p-4 sm:p-6 lg:grid-cols-5 lg:px-0 lg:py-10`}>
          {STEPS.map(({ at, name, words, result, mark, href }, i) => (
            <li key={name} className="relative flex min-w-0 gap-3 pb-5 sm:gap-4 last:pb-0 lg:flex-col lg:gap-0 lg:pb-0">
              {/* The badge and its line are in pixels, so larger text gets the width. The line that joins the steps: down the side on a phone, the sound itself on a computer. */}
              {i < STEPS.length - 1 ? <span aria-hidden className="absolute top-[48px] bottom-0 left-[24px] w-px bg-brand lg:hidden" /> : null}
              <Sound from={i} />
              <span aria-hidden className="ml-[calc(1.25rem+24px)] hidden h-5 w-px bg-brand lg:block" />
              <span className="relative flex size-[48px] shrink-0 items-center justify-center rounded-2xl border border-line bg-surface lg:ml-5">
                <img src={`/brand/services/${mark}`} alt="" width={24} height={24} loading="lazy" className="size-[24px] object-contain" />
              </span>
              <div className="min-w-0 flex-1 wrap-anywhere lg:mt-3 lg:pr-2 lg:pl-5">
                <p className="flex flex-wrap items-center justify-between gap-x-3 text-base leading-6 tabular-nums text-ink-muted">
                  {at}
                  <span className="lg:hidden">
                    <Tag tone="emerald">{result}</Tag>
                  </span>
                </p>
                <h3 className={NAME}>
                  <Link href={href} className={LINK}>
                    {name}
                  </Link>
                </h3>
                <p className={`${WORDS} mt-1`}>{words}</p>
                <p className="mt-2 max-lg:hidden">
                  <Tag tone="emerald">{result}</Tag>
                </p>
              </div>
            </li>
          ))}
        </ol>
      </div>
      <div className="px-4 pb-10 sm:px-8 lg:flex lg:items-baseline lg:gap-6 lg:pb-14">
        <h3 className="text-base leading-6 font-emphasis text-ink lg:shrink-0">It can call new leads from</h3>
        <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 lg:mt-0">
          {SOURCES.map(({ name, href }) => (
            <li key={name} className="text-base leading-6 text-ink-muted">
              <Link href={href} className={LINK}>
                {name}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}
