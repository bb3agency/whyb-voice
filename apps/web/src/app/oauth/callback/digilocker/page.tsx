"use client";

/**
 * `/oauth/callback/digilocker` — where DigiLocker sends the owner back, whatever they did there
 * (D-1213). It is registered with DigiLocker as it stands and returns to nothing else.
 *
 * It calls no API: it takes what came back out of the address bar at once and goes to Verify your
 * business, which finishes the check under the person's own session (`lib/digilockerReturn.ts`).
 */

import { useEffect, useRef, useState } from "react";

import { QueryProvider } from "@/app/queryProvider";
import { AUTH_BUTTON } from "@/components/authn/fields";
import { AuthCard, AuthHeading, AuthPageFrame } from "@/components/authPage";
import { PRIMARY_BUTTON } from "@/components/controls";
import { Skeleton } from "@/components/small";
import { clientConsoleUrl } from "@/lib/consoleOrigin";
import { keepDigiLockerReturn, readDigiLockerAddress } from "@/lib/digilockerReturn";

export default function DigiLockerCallbackPage() {
  const [stuck, setStuck] = useState<{ lead: string; way: string } | null>(null);
  const read = useRef(false);

  useEffect(() => {
    // Strict mode runs effects twice in development, and the address is emptied by the first.
    if (read.current) return;
    read.current = true;
    const back = readDigiLockerAddress(window.location.search);
    window.history.replaceState(null, "", window.location.pathname);
    if (back === null) {
      setStuck({ lead: "Nothing was recorded. Start again from your dashboard.", way: clientConsoleUrl("/c") });
      return;
    }
    const screen = `/c/${back.slug}/verify-business`;
    if (!keepDigiLockerReturn(back.slug, back.returned)) {
      setStuck({ lead: "This browser blocks storage, so nothing was recorded. Allow it and start again.", way: screen });
      return;
    }
    window.location.replace(screen);
  }, []);

  return (
    <QueryProvider>
      <AuthPageFrame realmLabel="Client dashboard">
        <AuthCard>
          {stuck ? (
            <>
              <AuthHeading title="DigiLocker did not finish" lead={stuck.lead} />
              <a href={stuck.way} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
                Go back
              </a>
            </>
          ) : (
            <>
              <AuthHeading title="Back from DigiLocker" />
              <Skeleton rows={2} label="Opening your verification…" />
            </>
          )}
        </AuthCard>
      </AuthPageFrame>
    </QueryProvider>
  );
}
