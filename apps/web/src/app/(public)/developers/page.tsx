import type { Metadata } from "next";
import type { ReactNode } from "react";

import { Details, type Detail } from "@/components/marketing/details";
import { StackedName } from "@/components/marketing/estate/stackedName";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { WORDS } from "@/components/marketing/home/frame";
import { OpenFromHash } from "@/components/marketing/openFromHash";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { ApiScene } from "@/components/marketing/scenes/referenceScenes";
import { JumpLinks, PageHero } from "@/components/marketing/why/pageHero";
import { ScrollRegion } from "@/components/scrollRegion";
import {
  API_BASE_URL,
  API_GROUPS,
  API_VERSION,
  WEBHOOK_EVENTS,
  type ApiGroup,
  type ApiInput,
} from "@/lib/developers/operations";
import { HUBS } from "@/lib/marketing/hubs";
import { contentShareImage, publicPageMetadata } from "@/lib/seo/metadata";

const HUB = HUBS["/developers"];

/**
 * `/developers` — the public API and webhooks release 0.6.1 shipped (master plan W2.10,
 * D-1047, D-1056).
 *
 * Generated, not written: the operations come from `lib/developers/operations.ts`, which a
 * test holds to `docs/api/public-openapi.json`, and the versioning, key and limit rules are
 * `docs/WEBHOOKS.md` §0 put in plain words. The container a key acts on is "your business
 * account" (founder, 28 Nov 2026: public text never says workspace). No provider is named
 * (D-679).
 *
 * Not built here, each for a stated reason: the IndiaMART-to-Telugu-call worked example
 * waits on the founder's Telugu wording; a Postman collection is not in the tree.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/developers",
  title: "AI calling API and webhooks — WHYB Voice",
  description:
    "The WHYB Voice public API and signed webhooks: keys, versions, limits, every endpoint " +
    "with the permission it needs, and the events you can receive.",
  image: contentShareImage("/developers", HUB.heading),
});

const SECTIONS = [
  { href: "#start", label: "First request" },
  { href: "#conventions", label: "Keys, limits and errors" },
  { href: "#api", label: "Endpoints" },
  { href: "#webhooks", label: "Webhooks" },
] as const;

/**
 * Code to read and retype. The code face joins some pairs of signs into one ("!=", "->"),
 * which nobody can copy by eye, so joining is off.
 */
const CODE = "[font-variant-ligatures:none]";

/** A summary from the API's own document, whose `backticked` words are code. */
function Summary({ text }: { text: string }) {
  return text.split("`").map((part, index) =>
    index % 2 === 1 ? (
      <code key={index} className={`text-sm whitespace-nowrap ${CODE}`}>
        {part}
      </code>
    ) : (
      part
    ),
  );
}

/** A code sample under its name, scrolling sideways in its own box, by keyboard too. */
function Sample({ label, children }: { label: string; children: string }) {
  return (
    <figure className="min-w-0">
      <figcaption className="mb-2 text-base text-ink">{label}</figcaption>
      <ScrollRegion label={label} className="rounded-xl bg-surface-muted">
        <pre className="p-4 text-sm leading-relaxed text-ink sm:p-5">
          <code className={CODE}>{children}</code>
        </pre>
      </ScrollRegion>
    </figure>
  );
}

function Cell({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    // eslint-disable-next-line jsx-a11y/no-interactive-element-to-noninteractive-role -- a stacked cell is no longer a cell unless it says so
    <td role="cell" className={`align-top max-sm:block sm:px-4 sm:py-3 ${className}`}>
      {children}
    </td>
  );
}

const CURL = `curl ${API_BASE_URL}/me \\
  -H "Authorization: Bearer cvk_live_…"`;

const VERIFY = `import hashlib, hmac, time

def verify(secret: str, header: str, body: bytes) -> bool:
    pairs = [p.split("=", 1) for p in header.split(",") if "=" in p]
    ts = [v for k, v in pairs if k == "t"]
    sigs = [v for k, v in pairs if k == "v1"]
    if len(ts) != 1 or not sigs or abs(time.time() - int(ts[0])) > 300:
        return False
    expected = hmac.new(secret.encode(), ts[0].encode() + b"." + body,
                        hashlib.sha256).hexdigest().encode()
    return any(hmac.compare_digest(expected, s.encode()) for s in sigs)`;

const ENVELOPE = `{
  "id": "0198c9a4-3f0e-7d21-9b4a-8c2e51d0af37",
  "api_version": "${API_VERSION}",
  "event": "lead.created",
  "account_id": "0198c2b1-77aa-7b90-8d13-402f9e6c1b55",
  "created_at": "2026-08-11T09:14:03.512345+00:00",
  "data": {
    "lead_id": "0198c9a4-3ef1-7c02-a5d6-1f7b30c88e21",
    "phone": "[redacted]",
    "name": "Ravi Kumar",
    "source": "webhook",
    "status": "new"
  },
  "event_id": "0198c9a4-3ee0-7a11-8c3d-5b9e20f1c7a4"
}`;

/** Every header a delivery carries (`integrations/service.deliver`). */
const HEADERS = `Content-Type: application/json
X-Whyb-Signature: t=1754903643,v1=5f0c…
X-Whyb-Timestamp: 1754903643
X-Whyb-Event: lead.created
X-Whyb-Delivery: 0198c9a4-3f0e-7d21-9b4a-8c2e51d0af37
User-Agent: Whyb-Webhooks/1`;

const CONVENTIONS: readonly { term: string; detail: string }[] = [
  {
    term: "Keys",
    detail:
      "A key starts cvk_live_ and is sent as a bearer token. It works only on /api/v1, and only " +
      "from a server: a request from a browser is refused. It can do no more than the person " +
      "who made it, and it expires after 90 days unless renewed.",
  },
  {
    term: "Versions",
    detail:
      `There is one version, ${API_VERSION}. Within a version we only add endpoints, optional ` +
      "fields and events. A breaking change is a new dated version, and your key stays on the " +
      "one it was made under. A request may name a version in the Whyb-Version header, and " +
      "every answer says its version there.",
  },
  {
    term: "Limits",
    detail:
      "Every answer carries RateLimit-Policy and RateLimit headers for the key’s per-minute " +
      "allowance. On a call they also carry the calls your business account has placed through " +
      "the API today. A refusal is 429 with Retry-After.",
  },
  {
    term: "Retries",
    detail:
      "Placing a call and sending a lead need an Idempotency-Key header. The same key twice " +
      "is the same request, so a retry never calls anyone a second time. A key is at most " +
      "255 characters, such as a UUID; a longer one is refused with 400 and the code " +
      "idempotency_key_too_long.",
  },
  {
    term: "Errors",
    detail:
      "Every refusal is an RFC 9457 problem document (application/problem+json). It has a stable " +
      "type, a sentence you can show a person, and what to do next.",
  },
  {
    term: "Pages",
    detail: "Lists come one page at a time with a cursor, newest first unless an endpoint says otherwise.",
  },
];

const RULES = CONVENTIONS.map(({ term, detail }): Detail => ({ key: term, name: term, words: <p>{detail}</p> }));

const PLACES: readonly { place: ApiInput["in"]; words: string }[] = [
  { place: "header", words: "Header" },
  { place: "query", words: "In the address, after ?" },
  { place: "body", words: "In the JSON body" },
];

/** What a request takes, by where it goes. A name with no "required" may be left out. */
function Inputs({ inputs }: { inputs: readonly ApiInput[] }) {
  return PLACES.map(({ place, words }) => {
    const here = inputs.filter((input) => input.in === place);
    return here.length === 0 ? null : (
      <div key={place} className="mt-3 max-w-xl text-sm text-ink-muted">
        <p>{words}</p>
        <ul className="mt-1 space-y-1">
          {here.map((input) => (
            <li key={input.name}>
              <code className={`text-ink ${CODE}`}>{input.name}</code>
              {input.required ? " (required). " : ". "}
              {input.note}
            </li>
          ))}
        </ul>
      </div>
    );
  });
}

/** One group of requests. On a phone each is a block of its own: the request, what it does, the
 *  permission. The roles are stated because `display: block` takes a table's away. */
function Requests({ group }: { group: ApiGroup }) {
  return (
    <ScrollRegion label={`${group.title} endpoints`} className="rounded-xl border border-line bg-surface">
      <table role="table" className="w-full text-left text-base max-sm:block sm:min-w-[40rem]">
        <caption className="sr-only">{group.title} endpoints</caption>
        <thead className="bg-app text-sm text-ink-muted max-sm:sr-only">
          <tr role="row">
            {["Request", "What it does", "Permission"].map((column) => (
              <th key={column} role="columnheader" scope="col" className="px-4 py-3 font-normal">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line max-sm:block">{/* a real table's own row lines, taste-skill-ignore */}
          {group.operations.map((op) => (
            <tr key={`${op.method} ${op.path}`} role="row" className="max-sm:block max-sm:space-y-2 max-sm:p-4">
              <th role="rowheader" scope="row" className="text-left align-top font-normal max-sm:block sm:px-4 sm:py-3 lg:whitespace-nowrap">
                <code className={`text-sm font-semibold wrap-anywhere text-ink ${CODE}`}>
                  {op.method} {op.path.replace("/api/v1", "")}
                </code>
              </th>
              <Cell className="text-pretty text-ink">
                <Summary text={op.summary} />
                {op.inputs ? <Inputs inputs={op.inputs} /> : null}
                {op.answer ? <p className="mt-3 max-w-xl text-sm text-ink-muted">{op.answer}</p> : null}
              </Cell>
              <Cell>
                <StackedName>Permission</StackedName>
                <code className={`text-sm text-ink-muted ${CODE}`}>{op.permission}</code>
              </Cell>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
}

/** The events by what they are about. The last takes every other, so a new event has a row. */
const EVENT_ROWS: readonly { name: string; takes: (event: string) => boolean }[] = [
  { name: "Call events", takes: (event) => event.startsWith("call.") },
  { name: "Lead events", takes: (event) => event.startsWith("lead.") },
  {
    name: "Campaign and do-not-call events",
    takes: (event) => !event.startsWith("call.") && !event.startsWith("lead."),
  },
];

const EVENTS: readonly Detail[] = EVENT_ROWS.map(({ name, takes }) => {
  const events = WEBHOOK_EVENTS.filter((event) => takes(event.name));
  return {
    key: name,
    name,
    mark: `${events.length} events`,
    words: (
      <dl className="space-y-3">
        {events.map((event) => (
          <div key={event.name}>
            <dt>
              <code className={`text-sm font-semibold text-ink ${CODE}`}>{event.name}</code>
            </dt>
            <dd>{event.when}</dd>
          </div>
        ))}
      </dl>
    ),
  };
});

/** What a receiver has to know, in the order it meets them: headers, body, then the check. */
const RECEIVING: readonly Detail[] = [
  {
    key: "headers",
    name: "Headers",
    words: (
      <>
        <Sample label="Headers on every delivery">{HEADERS}</Sample>
        <p>
          For now the same values also come in the older X-Calevate-* headers. If your receiver
          reads those, move to the X-Whyb-* names.
        </p>
      </>
    ),
  },
  {
    key: "body",
    name: "Body",
    words: (
      <>
        <p>
          The body is one JSON object. api_version names the shape it follows. Within a version we
          only add keys, so ignore ones you do not know. A test delivery also carries
          &quot;test&quot;: true.
        </p>
        <Sample label="A delivery body">{ENVELOPE}</Sample>
      </>
    ),
  },
  {
    key: "signature",
    name: "Signature",
    words: (
      <>
        <p>
          The X-Whyb-Signature header is an HMAC-SHA256 of the timestamp, a dot and the raw body,
          keyed with the destination’s secret. Check it on the bytes you received, reject a
          timestamp more than five minutes off, and compare in constant time.
        </p>
        <Sample label="Checking a signature in Python">{VERIFY}</Sample>
      </>
    ),
  },
  {
    key: "retries",
    name: "Retries and repeats",
    words: (
      <>
        <p>
          Only a 2xx counts as delivered, and redirects are not followed. If your server is down we
          retry for about 27 hours. Deduplicate on the envelope’s id, which stays the same across
          retries. Use event_id if you take the same event at two places, or from the events feed
          too.
        </p>
        <p>
          You can also pull the same events from the events feed.
        </p>
      </>
    ),
  },
];

/** A table or a code sample in a fold takes the whole column; the sentences keep a readable line. */
const WIDE = "[&>details>div]:max-w-none [&>details>div>p]:max-w-2xl";

export default function DevelopersPage() {
  return (
    <MarketingPage>
      <OpenFromHash />
      <PageHero
        title={HUB.heading}
        lede="Place calls, send leads and receive events from your own software."
        scene={<ApiScene />}
        light="evening"
        nav={<JumpLinks links={SECTIONS} />}
      />

      <Chapter>
        <Band id="start" title="Your first request">
          <div className={`${HOME.contentGap} grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2`}>
            <p className={`max-w-lg ${WORDS}`}>
              The account owner makes a key in the dashboard, under Integrations, API keys. It is
              shown once. Keep it on your server.
            </p>
            <Sample label="Check your key">{CURL}</Sample>
          </div>
        </Band>

        <Band id="conventions" title="Keys, limits and errors">
          <div className="mt-6 grid grid-cols-1 gap-x-10 lg:grid-cols-2 lg:items-start">
            <Details items={RULES.slice(0, 3)} />
            <Details items={RULES.slice(3)} className="border-dashed border-ink/20 max-lg:border-t" />
          </div>
        </Band>

        <Band
          id="api"
          title="Endpoints"
          lede="Each one lists the permission the key’s maker must hold."
        >
          <p className={`mt-6 wrap-anywhere ${WORDS}`}>
            Every path is under <code className={`text-ink ${CODE}`}>{API_BASE_URL}</code>. A call
            placed here passes the same checks as one placed by hand.
          </p>
          <Details
            className={`mt-3 ${WIDE}`}
            items={API_GROUPS.map((group) => ({
              key: group.id,
              name: group.title,
              mark: `${group.operations.length} requests`,
              words: <Requests group={group} />,
            }))}
          />
        </Band>

        <Band
          id="webhooks"
          title="Webhooks"
          lede="Choose the events each destination receives. Every delivery is signed."
        >
          <Details className={`mt-6 ${WIDE}`} items={[...EVENTS, ...RECEIVING]} />
        </Band>
      </Chapter>

      <ClosingCta
        line="Test it on your own account"
        body="Send a test delivery and make a test call before customers use it."
      />
    </MarketingPage>
  );
}
