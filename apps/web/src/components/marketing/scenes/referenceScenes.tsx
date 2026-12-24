import { Check, CreditCard, Link2, Server, UserPlus, Wallet, Webhook } from "lucide-react";

import { StatusPill, Tag, type LeadStatus } from "@/components/marketing/home/mockups/kit";
import { BUSINESS_TYPE_COPY } from "@/lib/marketing/businessTypes";

import { enters, Step, Swap, Then, type Beat } from "./parts";
import { Scene } from "./scene";

/**
 * The scenes of the pages a reader looks things up in: the resources, developers, business
 * types, Telugu and partner pages. Built from the same parts as `scenes.tsx`, one to a page.
 */

const CARD = "block rounded-2xl border border-line bg-surface p-4";
const CARD_NAME = "block text-sm text-ink-muted";

const STAGES: readonly LeadStatus[] = ["new", "contacted", "interested", "hot", "won", "lost"];

/** Three of our words, each beside the thing in the console it names. */
export function WordsScene() {
  return (
    <Scene label="Three words from the glossary as pictures. Lead status: new, contacted, interested, hot, won or lost. Redacted transcript: a phone number covered over. Do-not-call list: a number crossed out, so it is not called.">
      <span className="flex flex-col gap-2">
        <span className={CARD}>
          <span className="block text-base text-ink">Lead status</span>
          <span className="mt-3 flex flex-wrap gap-1.5">
            {STAGES.map((status, i) => (
              <span key={status} className={enters((1 + i) as Beat, "sc-pop")}>
                <StatusPill status={status} />
              </span>
            ))}
          </span>
        </span>
        <span className={CARD}>
          <span className="block text-base text-ink">Redacted transcript</span>
          <span className="mt-2 block text-base leading-7 text-ink-muted">
            Send it to{" "}
            {/* The mark `apps/workers/redaction.py` writes over a number. */}
            <span className={`inline-block rounded bg-surface-muted px-1.5 text-ink ${enters(7, "sc-pop")}`}>[phone ••23]</span>, please.
          </span>
        </span>
        <span className={CARD}>
          <span className="block text-base text-ink">Do-not-call list</span>
          <span className="mt-2 flex items-center justify-between gap-3 text-base tabular-nums text-ink-muted">
            <span className="relative">
              98XXX XX123
              <span className={`absolute inset-x-0 top-1/2 h-px bg-chart-danger ${enters(8, "sc-draw")} sc-across`} />
            </span>
            <span className={enters(9, "sc-pop")}>
              <Tag>Not called</Tag>
            </span>
          </span>
        </span>
      </span>
    </Scene>
  );
}

/** A lead out, a call, and the event that comes back: the two halves of the API. */
export function ApiScene() {
  return (
    <Scene label="Your server sends a lead with POST /leads. The agent calls the person, who answers. When the call is finished, a signed call.completed event arrives at your server.">
      <Step icon={Server} title={<code className="text-base wrap-anywhere">POST /leads</code>} note="From your server" />
      <Then beat={1} />
      <Step title="The agent calls them" beat={2} end={<Swap beat={4} from={<Tag>Calling</Tag>} to={<Tag tone="emerald">Answered</Tag>} />} />
      <Then beat={5} />
      <Step
        icon={Webhook}
        tone="go"
        title={<code className="text-base wrap-anywhere">call.completed</code>}
        note="To your server"
        beat={6}
        end={
          <span className={enters(8, "sc-pop")}>
            <Tag tone="emerald">Signed</Tag>
          </span>
        }
      />
    </Scene>
  );
}

const OFFERED = ["restaurant", "salon", "education"] as const;
const CHOSEN = BUSINESS_TYPE_COPY.find((type) => type.key === "salon");

/** A kind of business is picked, and the agent's own list appears: the seed's words. */
export function ChooseTypeScene() {
  const fields = CHOSEN?.fields ?? [];
  return (
    <Scene label={`At signup you pick “${CHOSEN?.label ?? ""}”. Your agent then writes down: ${fields.join(", ").toLowerCase()}.`}>
      <span className={CARD}>
        <span className={CARD_NAME}>Your kind of business</span>
        <span className="mt-1 block divide-y divide-line">
          {BUSINESS_TYPE_COPY.filter((type) => OFFERED.some((key) => key === type.key)).map((type) => (
            <span key={type.key} className="flex items-center justify-between gap-3 py-3 text-base leading-5 text-ink last:pb-0">
              {type.label}
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line">
                {type.key === CHOSEN?.key ? (
                  <span className={`flex size-6 items-center justify-center rounded-full bg-action text-on-action ${enters(2, "sc-pop")}`}>
                    <Check className="size-4" strokeWidth={2.5} />
                  </span>
                ) : null}
              </span>
            </span>
          ))}
        </span>
      </span>
      <Then beat={3} />
      <span className={`${CARD} ${enters(4)}`}>
        <span className={CARD_NAME}>Your agent writes down</span>
        <span className="mt-1 block">
          {fields.map((field, i) => (
            <span key={field} className={`flex items-center gap-2.5 py-1 text-base text-ink last:pb-0 ${enters((5 + i) as Beat)}`}>
              <Check className="size-4 shrink-0 text-brand-strong" strokeWidth={2} />
              {field}
            </span>
          ))}
        </span>
      </span>
    </Scene>
  );
}

function LanguageName({ name, on }: { name: string; on: boolean }) {
  return (
    <span className={`flex min-h-9 items-center rounded-full px-3.5 text-base ${on ? "bg-action text-on-action" : "text-ink-muted"}`}>
      {name}
    </span>
  );
}

/** The caller changes language, and the agent goes with them. Each line is in the language it is said in, with the English under it. */
export function LanguageScene({
  lines,
}: {
  /** An agent's line in the first language, then a caller's and the agent's in the second. */
  lines: readonly { readonly who: string; readonly language: string; readonly lang: string; readonly says: string; readonly en: string }[];
}) {
  const first = lines[0]?.language ?? "";
  const second = lines[1]?.language ?? "";
  return (
    <Scene label={`A call in ${first}. A caller speaks ${second}, and the agent answers in ${second}.`}>
      <span className="flex justify-center">
        <span className="flex flex-wrap rounded-3xl border border-line bg-surface p-1">
          <Swap beat={3} from={<LanguageName name={first} on />} to={<LanguageName name={first} on={false} />} />
          <Swap beat={3} from={<LanguageName name={second} on={false} />} to={<LanguageName name={second} on />} />
        </span>
      </span>
      <span className="mt-5 flex flex-col gap-2">
        {lines.map(({ who, lang, says, en }, i) => {
          const agent = who === "Agent";
          return (
            <span key={says} className={`flex ${agent ? "justify-end" : "justify-start"} ${enters((i * 3) as Beat)}`}>
              <span
                className={`max-w-[90%] rounded-2xl px-4 py-2.5 ${agent ? "rounded-br-sm bg-brand-soft" : "rounded-bl-sm border border-line bg-surface"}`}
              >
                <span lang={lang} className="block text-base leading-normal text-ink">
                  {says}
                </span>
                <span className="mt-0.5 block text-sm leading-snug text-ink-muted">{en}</span>
              </span>
            </span>
          );
        })}
      </span>
    </Scene>
  );
}

/** A link, a signup, a first payment, a credit. No amount: the page prints the API's. */
export function ReferScene() {
  return (
    <Scene label="You share your link. A business signs up through it. When it first pays, calling credit goes on your account.">
      <Step icon={Link2} title="You share your link" />
      <Then beat={1} />
      <Step icon={UserPlus} title="A business signs up" note="Through your link, or with your code" beat={2} />
      <Then beat={4} />
      <Step icon={CreditCard} title="It pays for the first time" beat={5} />
      <Then beat={7} />
      <Step icon={Wallet} tone="go" title="Calling credit for you" beat={8} />
    </Scene>
  );
}
