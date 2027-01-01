"use client";

import { useCallback, useState } from "react";

import { PageStack } from "@/components/console/panel";
import { RestrictionNote } from "@/components/ui";
import { parsePastedNumbers, type DncSource } from "@/lib/api/dnc";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";

import { Complaints } from "./Complaints";
import { ConsentPosture } from "./ConsentPosture";
import { useDncCopilot } from "./copilot";
import { NumberField } from "./NumberField";
import { SuppressedList } from "./SuppressedList";

/**
 * Do not call (SEC-COMP §3, hard rule 5): the suppression list the dispatch gate reads on
 * every call, made visible and writable by the client.
 *
 * Checking a number needs only `leads:read`, so every viewer can ask the question people
 * arrive with. Adding needs `leads:write`, which staff hold: whoever is told "never call me"
 * records it. Taking one off needs `leads:dispatch`, the owner's (D-1372). Both are writable in
 * a view-as session, so support can suppress a number with the client on the phone. "May this
 * session write" goes through `useWriteAccess`, so "we could not find out" is said rather than
 * rendered as a missing form.
 */
export default function DoNotCallPage() {
  const session = useClientSession();
  const add = useWriteAccess(session, "leads:write", "add numbers to this list");
  const takeOff = useWriteAccess(session, "leads:dispatch", "take numbers off this list or change who your agents may call");
  const said = add.reason ?? takeOff.reason;
  const [paste, setPaste] = useState("");
  const [source, setSource] = useState<DncSource>("manual");
  const [listChanged, setListChanged] = useState(0);
  const takenOff = useCallback(() => setListChanged((count) => count + 1), []);
  const parsed = parsePastedNumbers(paste);
  useDncCopilot({ session, paste, parsed, source, setSource, add, takeOff });

  return (
    <PageStack>
      <RestrictionNote reason={said} />

      {/* Checking comes first: "did we stop calling this person?" is the question people
          arrive with, and the one thing everyone with access may do. */}
      <NumberField
        session={session}
        value={paste}
        onChange={setPaste}
        parsed={parsed}
        source={source}
        onSourceChange={setSource}
        canAdd={add.allowed}
        canTakeOff={takeOff.allowed}
        listChanged={listChanged}
      />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:gap-4 [&>:only-child]:col-span-full">
        {/* Shows only when one exists, and before the setting: a complaint has a deadline. */}
        <Complaints session={session} />
        {/* The list names people we must not ring; this says whether anyone with no record
            at all may be rung. */}
        <ConsentPosture session={session} saidAbove={said !== null} />
      </div>
      <SuppressedList session={session} canTakeOff={takeOff.allowed} onTakenOff={takenOff} />
    </PageStack>
  );
}
