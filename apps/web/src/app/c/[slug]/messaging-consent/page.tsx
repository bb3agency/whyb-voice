"use client";

import { useState } from "react";

import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { PageColumns, PageStack } from "@/components/console/panel";
import { FootedDrawer } from "@/components/formFoot";
import { PenLine } from "lucide-react";

import { PRIMARY_BUTTON, RestrictionNote, SECONDARY_BUTTON } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";

import { ConsentLookup } from "./ConsentLookup";
import { useConsentForm } from "./consentForm";
import { useConsentCopilot } from "./copilot";
import { HowItWorks } from "./HowItWorks";
import { RecordConsent } from "./RecordConsent";
import { CONSENT_COPY as COPY } from "./copy";

/**
 * Messaging consent (SEC-COMP §4): the record of who said we may message them.
 *
 * Checking a number is the screen's job; recording an answer is the rarer one and opens in
 * a drawer. THIS IS NOT CONSENT TO BE CALLED: a campaign's `consent_source` and a callback
 * never satisfy it, a follow-up still passes the do-not-call gate first, and every
 * sentence here that could read as clearance for a CALL is absent or names its gate.
 * Expired is not green: the verdict renders the server's `messageable`, so a year-old
 * grant reads as not messageable with the date it lapsed.
 */
export default function MessagingConsentPage() {
  const session = useClientSession();
  const form = useConsentForm(session);
  const [recording, setRecording] = useState(false);

  // Recording is `leads:dispatch`, the authority that causes a person to be contacted,
  // because an opt-in is that decision. The lookup is `leads:read` and is never gated.
  const write = useWriteAccess(
    session,
    "leads:dispatch",
    "record what a customer said about being messaged",
  );

  useConsentCopilot(form, write);

  const openRecord = () => {
    // The number just checked is the one being recorded against, never one from an earlier look.
    form.startAgain(form.lookupPhone.trim());
    setRecording(true);
  };

  return (
    <PageStack>
      <PageTop
        summary={
          <>
            {/* The second sentence keeps a WhatsApp opt-in from reading as permission to CALL. */}
            {COPY.description} {COPY.separate}{" "}
            <InfoTip label="messaging consent" className="-my-3">
              <p>{COPY.descriptionTip}</p>
            </InfoTip>
          </>
        }
        actions={
          write.allowed ? (
            <button type="button" onClick={openRecord} className={PRIMARY_BUTTON}>
              <PenLine aria-hidden className="h-4 w-4" />
              {COPY.recordAnswer}
            </button>
          ) : undefined
        }
      />

      <RestrictionNote reason={write.reason} />

      {/* The question people arrive with, and the one thing everyone with access may do. */}
      <PageColumns side={<HowItWorks />}>
        <ConsentLookup
          form={form}
          recordAction={
            write.allowed ? (
              <button type="button" onClick={openRecord} className={`${SECONDARY_BUTTON} max-sm:w-full`}>
                <PenLine aria-hidden className="h-4 w-4" />
                {COPY.recordTheirs}
              </button>
            ) : undefined
          }
        />
      </PageColumns>

      <FootedDrawer
        open={recording && write.allowed}
        onClose={() => {
          setRecording(false);
          // The drawer has asked about anything typed, so nothing of it waits for the next person.
          form.startAgain();
        }}
        title={COPY.drawerTitle}
        width="md"
      >
        <RecordConsent form={form} />
      </FootedDrawer>
    </PageStack>
  );
}
