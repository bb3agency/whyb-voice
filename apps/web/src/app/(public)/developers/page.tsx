import type { Metadata } from "next";
import type { ReactNode } from "react";

import { ChevronDown } from "lucide-react";

import { StackedName } from "@/components/marketing/estate/stackedName";
import { FOLD_MARK, FOLD_SUMMARY } from "@/components/marketing/fold";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { ClosingCta, FILL_ROW_2, MarketingPage } from "@/components/marketing/pageShell";
import { JumpLinks, PageHero } from "@/components/marketing/why/pageHero";
import { ScrollRegion } from "@/components/ui";
import { API_BASE_URL, API_GROUPS, API_VERSION, WEBHOOK_EVENTS } from "@/lib/developers/operations";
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
  { href: "#start", label: "Start" },
  { href: "#conventions", label: "Conventions" },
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
      <figcaption className="mb-2 text-base font-semibold text-ink">{label}</figcaption>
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
      "A key starts cvk_live_ and is sent as a bearer token. It works only on /api/v1, only " +
      "from a server: a request from a browser is refused. A key never does more than the " +
      "person who made it may do, and it expires after 90 days unless renewed.",
  },
  {
    term: "Versions",
    detail:
      `There is one version, ${API_VERSION}. Within a version we only add: an endpoint, an ` +
      "optional field, an event. A change that would break you is a new dated version; your " +
      "key stays on the one it was made under, and a request may name one in the " +
      "Whyb-Version header. Every answer says its version in the same header.",
  },
  {
    term: "Limits",
    detail:
      "Every answer carries RateLimit-Policy and RateLimit headers for the key’s per-minute " +
      "allowance and, on a call, the calls your business account has placed through the API " +
      "today. A refusal is 429 with Retry-After.",
  },
  {
    term: "Retries",
    detail:
      "Placing a call and sending a lead need an Idempotency-Key header. The same key twice " +
      "is the same request, so a retry never rings anyone a second time.",
  },
  {
    term: "Errors",
    detail:
      "Every refusal is an RFC 9457 problem document (application/problem+json) with a stable " +
      "type, a sentence you can show a person, and what to do next.",
  },
  {
    term: "Pages",
    detail: "Lists come a page at a time with a cursor, newest first unless an endpoint says otherwise.",
  },
];

export default function DevelopersPage() {
  return (
    <MarketingPage>
      <PageHero
        label="Developers"
        title={HUB.heading}
        lede="Send leads in, place calls, run campaigns and hear what happened, through one API and signed webhooks. Every call it places passes the same checks as one placed by hand."
        nav={<JumpLinks links={SECTIONS} />}
      />

      <Chapter tone="app">
        <Band id="start" eyebrow="Start" title="A key, then one request">
          <div className={`${HOME.contentGap} grid grid-cols-1 ${HOME.itemGap} lg:grid-cols-2 lg:items-start`}>
            <div className={`space-y-4 text-pretty text-ink ${HOME.bodySm}`}>
              <p>
                The owner of a business account makes a key in the dashboard, under
                Integrations, API keys. The key is shown once; keep it on your server.
              </p>
              <p>
                Then ask who you are. The answer names the business account and the key, and
                its headers carry your limits and the API version.
              </p>
            </div>
            <Sample label="First request">{CURL}</Sample>
          </div>
        </Band>
      </Chapter>

      <Chapter tone="raised">
        <Band id="conventions" eyebrow="Conventions" title="What holds for every endpoint">
          <dl className={`${HOME.contentGap} grid ${HOME.itemGap} md:grid-cols-2`}>
            {CONVENTIONS.map(({ term, detail }) => (
              <div key={term} className={HOME.panel}>
                <dt className={`${HOME.itemTitle} font-semibold text-ink`}>{term}</dt>
                <dd className={`mt-2 text-pretty text-ink-muted ${HOME.bodySm}`}>{detail}</dd>
              </div>
            ))}
          </dl>
        </Band>
      </Chapter>

      <Chapter tone="app">
        <Band
          id="api"
          eyebrow="Endpoints"
          title="Everything the API does"
          lede={`Every path is under ${API_BASE_URL}. The permission is the one the key’s maker must hold.`}
        >
          <div className={`${HOME.contentGap} space-y-10`}>
            {API_GROUPS.map((group) => (
              <section key={group.id} aria-labelledby={`api-${group.id}`}>
                <h3 id={`api-${group.id}`} className={`${HOME.itemTitle} font-semibold text-ink`}>
                  {group.title}
                </h3>
                <ScrollRegion
                  label={`${group.title} endpoints`}
                  className="mt-4 rounded-xl border border-line bg-surface"
                >
                  {/* On a phone each call is a block of its own: the request, what it does, the
                      permission. The roles are stated because `display: block` takes a table's away. */}
                  <table role="table" className="w-full text-left text-base max-sm:block sm:min-w-[40rem]">
                    <caption className="sr-only">{group.title} endpoints</caption>
                    <thead className="bg-surface-muted text-sm text-ink-muted max-sm:sr-only">
                      <tr role="row">
                        {["Request", "What it does", "Permission"].map((column) => (
                          <th
                            key={column}
                            role="columnheader"
                            scope="col"
                            className="px-4 py-3 font-semibold"
                          >
                            {column}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line max-sm:block">{/* a real table's own row lines, taste-skill-ignore */}
                      {group.operations.map((op) => (
                        <tr
                          key={`${op.method} ${op.path}`}
                          role="row"
                          className="max-sm:block max-sm:space-y-2 max-sm:p-4"
                        >
                          <th role="rowheader" scope="row" className="text-left align-top font-normal max-sm:block sm:px-4 sm:py-3 sm:whitespace-nowrap">
                            <code className={`text-sm font-semibold break-words text-ink ${CODE}`}>
                              {op.method} {op.path.replace("/api/v1", "")}
                            </code>
                          </th>
                          <Cell className="text-pretty text-ink">
                            <Summary text={op.summary} />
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
              </section>
            ))}
          </div>
        </Band>
      </Chapter>

      <Chapter tone="raised">
        <Band
          id="webhooks"
          eyebrow="Webhooks"
          title="Hear about it as it happens"
          lede="Choose the events a destination receives. Each delivery is signed, retried for about 27 hours if your server is down, and can be pulled from the events feed instead if you would rather not run an endpoint."
        >
          <div className={`${HOME.contentGap} space-y-10`}>
            <dl className={`grid gap-4 sm:grid-cols-2 ${FILL_ROW_2}`}>
              {WEBHOOK_EVENTS.map((event) => (
                <div key={event.name} className="rounded-xl border border-line bg-surface p-4 sm:p-5">
                  <dt>
                    <code className="text-sm font-semibold text-ink">{event.name}</code>
                  </dt>
                  <dd className={`mt-1 text-pretty text-ink-muted ${HOME.bodySm}`}>{event.when}</dd>
                </div>
              ))}
            </dl>
            <div className={`min-w-0 space-y-4 text-pretty text-ink ${HOME.bodySm}`}>
              {/* The words keep a readable line; the samples take the full width, in the order a
                  receiver meets them: the headers, the body, then the check over both. */}
              <Sample label="Headers on every delivery">{HEADERS}</Sample>
              <details className="group/fold">
                <summary className={`${FOLD_SUMMARY} font-semibold text-ink`}>
                  If your receiver was built before the headers were renamed
                  <ChevronDown aria-hidden className={FOLD_MARK} />
                </summary>
                <p className="mt-2 max-w-3xl text-ink-muted">
                  The same values also come in the X-Calevate-* headers for now. Move to the
                  X-Whyb-* names.
                </p>
              </details>
              <p className="max-w-3xl">
                The body is one JSON object. api_version names the shape it follows; within a
                version we only add keys, so ignore ones you do not know. A test delivery also
                carries &quot;test&quot;: true.
              </p>
              <Sample label="A delivery body">{ENVELOPE}</Sample>
              <p className="max-w-3xl">
                The X-Whyb-Signature header is an HMAC-SHA256 of the timestamp, a dot and
                the raw body, keyed with the destination’s secret. Verify it on the bytes you
                received, reject a timestamp more than five minutes off, and compare in constant
                time.
              </p>
              <Sample label="Checking a signature in Python">{VERIFY}</Sample>
              <p className="max-w-3xl">
                Only a 2xx counts as delivered and redirects are not followed. Deduplicate on the
                envelope’s id, which stays the same across retries. Use event_id when you take
                the same event at two places, or from the events feed too.
              </p>
            </div>
          </div>
        </Band>
      </Chapter>

      <ClosingCta
        line="Build it on your own business account first"
        body="A test delivery and a test call are enough to see the whole path before a customer is on it."
      />
    </MarketingPage>
  );
}
