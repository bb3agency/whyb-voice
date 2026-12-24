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

/** The strip under the hero. These are tools it works with, never customers. */
export function Connects() {
  return (
    <Section className="flex flex-wrap items-center gap-x-5 gap-y-4 px-4 py-5 sm:px-8 lg:justify-between lg:px-12">
      <h2 className="text-base text-ink-muted sm:max-lg:w-full">
        <Link
          href="/integrations"
          className="rounded-sm underline-offset-4 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:inline-block touch:py-2.5"
        >
          Works with
        </Link>
      </h2>
      <ul className="contents">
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
            {/* On a phone the marks stand alone in one row; their names are still read out. */}
            <span className="max-sm:sr-only">{name}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
