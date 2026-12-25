"use client";

import Link from "next/link";
import { useState } from "react";

import { INLINE_LINK, LONE_LINK } from "@/components/marketing/pageShell";
import { PICKER_TRADES, type TradeCall } from "@/lib/marketing/tradeCalls";

import { Section, TITLE, TRAY, TRAY_EDGE, WORDS } from "./frame";
import { Tag } from "./mockups/kit";

const AGENT_SIDE = "self-end rounded-br-sm bg-brand-soft";
const CUSTOMER_SIDE = "self-start rounded-bl-sm border border-line bg-surface";

function Bubble({ who, says }: { who: "Customer" | "Agent"; says: string }) {
  const agent = who === "Agent";
  return (
    <div className={`max-w-[92%] min-w-0 wrap-anywhere rounded-2xl px-4 py-2.5 ${agent ? AGENT_SIDE : CUSTOMER_SIDE}`}>
      <p className="text-base leading-6 text-ink-muted max-lg:text-[13px] max-lg:leading-5">{who}</p>
      <p className="text-base leading-6 text-pretty text-ink">{says}</p>
    </div>
  );
}

function Call({ call }: { call: TradeCall }) {
  return (
    <div className={`${TRAY} grid flex-1 grid-cols-1 items-center gap-4 p-4 max-sm:p-2.5 max-sm:pt-4 sm:p-6 lg:grid-cols-[1.4fr_1fr] lg:gap-10 lg:px-10 lg:py-8`}>
      <div className="flex flex-col gap-2 max-sm:px-1">
        <Bubble who="Customer" says={call.asks} />
        <Bubble who="Agent" says={call.says} />
      </div>
      <div className="min-w-0 rounded-2xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-base font-emphasis text-ink">Written down</p>
          <Tag tone="emerald">{call.end}</Tag>
        </div>
        <dl className="mt-2 divide-y divide-line">
          {call.noted.map(([label, value]) => (
            <div key={label} className="flex flex-wrap justify-between gap-x-4 py-2 text-base leading-6 wrap-anywhere max-sm:items-baseline max-sm:gap-x-3 max-sm:last:pb-0">
              <dt className="text-ink-muted max-sm:text-sm">{label}</dt>
              <dd className="ml-auto text-right text-pretty text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

/**
 * Who it is for. Picking a trade shows a call of theirs under the row: what was asked, what the
 * agent said and what it wrote down, with the door to that trade's own page.
 *
 * All eight are in the document and share one grid cell, so the page keeps its height when the
 * choice changes. `invisible` also takes the seven others out of the tab order and away from a
 * screen reader.
 */
export function Trades() {
  const [chosen, setChosen] = useState(PICKER_TRADES[0]?.slug);
  return (
    <Section id="trades">
      <div className="flex flex-col gap-3 px-4 pt-6 pb-4 max-lg:gap-5 max-lg:pt-16 max-lg:pb-5 sm:px-8 lg:flex-row lg:items-center lg:gap-8">
        {/* A label beside its row on a computer; on a phone it stands alone, so it is a title there. */}
        <h2 className={`shrink-0 ${TITLE} lg:text-base lg:leading-normal lg:tracking-normal lg:text-ink-muted`}>Made for</h2>
        {/* On a phone, one row moved with a thumb. */}
        <ul className="-mx-4 flex gap-1.5 overflow-x-auto px-4 max-sm:-mx-[29px] max-sm:px-[29px] [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden">
          {PICKER_TRADES.map(({ slug, label }) => (
            <li key={slug}>
              <button
                type="button"
                aria-pressed={slug === chosen}
                onClick={() => setChosen(slug)}
                className={`press inline-flex min-h-9 cursor-pointer items-center whitespace-nowrap rounded-full border px-3.5 text-base text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:min-h-11 ${
                  slug === chosen ? "border-action bg-brand-soft" : "border-line bg-surface hover:border-ink/40"
                }`}
              >
                {label}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className={`grid grid-cols-1 pb-6 max-sm:pb-3 ${TRAY_EDGE} lg:px-3`}>
        {PICKER_TRADES.map(({ slug, label, call }) => (
          <div
            key={slug}
            data-trade={slug}
            className={`flex min-w-0 flex-col transition-opacity duration-(--duration-base) ease-out [grid-area:1/1] ${
              slug === chosen ? "" : "invisible opacity-0"
            }`}
          >
            <h3 className="sr-only">{label}</h3>
            <Call call={call} />
            <p className={`${WORDS} mt-3 flex flex-wrap items-center justify-between gap-x-6 max-sm:px-2.5 lg:px-5`}>
              <span>An example call, written in English.</span>
              <Link href={`/industries/${slug}`} className={`${INLINE_LINK} ${LONE_LINK}`}>
                More for {label.toLowerCase()}
              </Link>
            </p>
          </div>
        ))}
      </div>
    </Section>
  );
}
