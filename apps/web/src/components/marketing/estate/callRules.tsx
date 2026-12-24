import Link from "next/link";

import type { Detail } from "@/components/marketing/details";
import { KeptWords } from "@/components/marketing/keptWords";
import { INLINE_LINK } from "@/components/marketing/pageShell";
import { COMPLIANCE_INVARIANTS } from "@/lib/marketing/compliance";

/**
 * The four rules every call keeps, word for word, as one row of a page's folded list. For a page
 * whose subject is something else; `DialRulesBand` draws them on a page about the rules.
 */
export const CALL_RULES: Detail = {
  key: "call-rules",
  name: "Rules on every call",
  words: (
    <>
      <dl className="space-y-3">
        {COMPLIANCE_INVARIANTS.map(({ title, body }) => (
          <div key={title}>
            <dt className="text-ink">{title}</dt>
            <dd>
              <KeptWords text={body} />
            </dd>
          </div>
        ))}
      </dl>
      <p>
        <Link href="/trust" className={INLINE_LINK}>
          See how each rule works
        </Link>
      </p>
    </>
  ),
};
