"use client";

import Link from "next/link";
import { useState } from "react";

import { INLINE_LINK } from "@/components/marketing/pageShell";
import { PICKER_TRADES, type TradeCall } from "@/lib/marketing/tradeCalls";

import { Head, NAME, Section, TRAY, WORDS } from "./frame";
import { Tag } from "./mockups/kit";

const AGENT_SIDE = "self-end rounded-br-sm bg-brand-soft";
const CUSTOMER_SIDE = "self-start rounded-bl-sm border border-line bg-surface";

function Bubble({ who, says }: { who: "Customer" | "Agent"; says: string }) {
  const agent = who === "Agent";
  return (
    <div
      className={`max-w-[92%] min-w-0 wrap-anywhere rounded-2xl px-4 py-2.5 ${agent ? AGENT_SIDE : CUSTOMER_SIDE}`}
    >
      <p className="text-base leading-6 text-ink-muted">{who}</p>
      <p className="text-base leading-6 text-pretty text-ink">{says}</p>
    </div>
  );
}

function Call({ call }: { call: TradeCall }) {
  return (
    <div className={`${TRAY} grid grid-cols-1 items-center gap-4 p-4 sm:p-6 xl:grid-cols-[1.15fr_1fr] xl:gap-6`}>
      <div className="flex flex-col gap-2">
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
            <div key={label} className="flex flex-wrap justify-between gap-x-4 py-2 text-base leading-6 wrap-anywhere">
              <dt className="text-ink-muted">{label}</dt>
              <dd className="ml-auto text-right text-pretty text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

/**
 * The visitor picks their trade and sees a call of theirs: what was asked, what the agent said
 * and what it wrote down. It stands high on the page because an owner looks for themselves first.
 *
 * All eight are in the document and share one grid cell, so the page keeps its height when the
 * choice changes. `invisible` also takes the seven others out of the tab order and away from a
 * screen reader.
 */
export function Trades({ does }: { does: Readonly<Record<string, string>> }) {
  const [chosen, setChosen] = useState(PICKER_TRADES[0]?.slug);
  return (
    <Section id="trades">
      <Head title="See it for your business">Pick yours. These are example calls, written out in English.</Head>
      <div className="px-4 pb-10 sm:px-8 lg:grid lg:grid-cols-[16.5rem_minmax(0,1fr)] lg:gap-6 lg:pb-16">
        {/* On a phone, one row moved with a thumb. */}
        <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-4 [scrollbar-width:none] sm:-mx-8 sm:px-8 lg:mx-0 lg:flex-col lg:gap-0 lg:overflow-visible lg:p-0 [&::-webkit-scrollbar]:hidden">
          {PICKER_TRADES.map(({ slug, label }) => {
            const on = slug === chosen;
            return (
              <li key={slug} className="shrink-0">
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => setChosen(slug)}
                  className={`min-h-11 cursor-pointer rounded-full border px-4 text-left text-base whitespace-nowrap transition-colors duration-(--duration-fast) ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:ring-inset lg:w-full lg:whitespace-normal lg:rounded-xl lg:border-transparent lg:text-lg ${
                    on ? "border-action bg-brand-soft font-emphasis text-ink" : "border-line text-ink-muted hover:text-ink lg:hover:bg-app"
                  }`}
                >
                  {label}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="grid min-w-0 grid-cols-1">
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
              <p className={`${NAME} mt-4 text-pretty`}>{does[slug]}</p>
              <p className={`${WORDS} mt-1`}>
                <Link href={`/industries/${slug}`} className={INLINE_LINK}>
                  More for {label.toLowerCase()}
                </Link>
              </p>
            </div>
          ))}
        </div>
      </div>
    </Section>
  );
}
