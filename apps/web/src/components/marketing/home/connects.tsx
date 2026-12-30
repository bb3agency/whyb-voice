import Link from "next/link";

import { Section } from "./frame";

/** What an agent sends its leads and bookings to. Each has a page under `/integrations`. */
const TOOLS: readonly { name: string; mark: string }[] = [
  { name: "WhatsApp", mark: "whatsapp.svg" },
  { name: "Google Sheets", mark: "google-sheets.svg" },
  { name: "Google Calendar", mark: "google-calendar.svg" },
  { name: "HubSpot", mark: "hubspot.png" },
  { name: "Zoho CRM", mark: "zoho.ico" },
];

/** The sixth, which makes two even rows of three on a phone and a tablet. From there to a wide window five fill the row. */
const SIXTH = { name: "Razorpay", mark: "razorpay.png" };

/** The strip under the hero. These are tools it works with, never customers. */
export function Connects() {
  return (
    <Section className="flex flex-wrap items-center gap-x-5 gap-y-4 px-4 py-5 max-sm:px-1.5 max-sm:pt-4 max-sm:pb-6 sm:px-8 lg:justify-between">
      <h2 className="text-base text-ink-muted max-lg:w-full max-sm:px-2.5">
        <Link
          href="/integrations"
          className="rounded-sm underline-offset-4 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:inline-block touch:min-h-11 touch:py-2.5"
        >
          Works with
        </Link>
      </h2>
      <ul className="grid w-full grid-cols-1 gap-y-6 min-[18rem]:grid-cols-3 sm:gap-y-4 lg:contents">
        {[...TOOLS, SIXTH].map(({ name, mark }) => (
          <li key={name} className={`flex min-w-0 items-center wrap-anywhere gap-2.5 text-base font-emphasis text-ink max-sm:flex-col max-sm:px-1 max-sm:text-center max-sm:leading-5 ${name === SIXTH.name ? "lg:max-xl:hidden" : ""}`}>
            <img
              src={`/brand/services/${mark}`}
              alt=""
              width={28}
              height={28}
              loading="lazy"
              className="size-7 shrink-0 object-contain"
            />
            {name}
          </li>
        ))}
      </ul>
    </Section>
  );
}
