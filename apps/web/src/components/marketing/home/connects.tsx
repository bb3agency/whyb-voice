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

/** The strip under the hero. These are tools it works with, never customers. A phone leaves it out: the call further down (`onCall.tsx`) names the same tools. */
export function Connects() {
  return (
    <Section className="flex flex-wrap max-sm:hidden items-center gap-x-5 gap-y-4 px-4 py-5 sm:px-8 lg:justify-between">
      <h2 className="text-base text-ink-muted max-lg:w-full">
        <Link
          href="/integrations"
          className="rounded-sm underline-offset-4 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:inline-block touch:py-2.5"
        >
          Works with
        </Link>
      </h2>
      <ul className="grid w-full justify-start gap-x-4 gap-y-3 min-[18rem]:grid-cols-[auto_auto] sm:contents">
        {TOOLS.map(({ name, mark }) => (
          <li key={name} className="flex items-center gap-2 text-base font-emphasis text-ink-muted">
            <img
              src={`/brand/services/${mark}`}
              alt=""
              width={20}
              height={20}
              loading="lazy"
              className="size-5 object-contain opacity-70 grayscale"
            />
            {name}
          </li>
        ))}
      </ul>
    </Section>
  );
}
