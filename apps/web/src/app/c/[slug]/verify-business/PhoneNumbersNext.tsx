"use client";

import Link from "next/link";

import { Phone } from "lucide-react";

import { SentenceRow } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import { numberStage, type OwnNumbersStatus } from "@/lib/api/ownNumbers";
import { useClientRealm } from "@/lib/api/session";
import { useFromHere } from "@/lib/useWayBack";

/**
 * Verifying the business is step 1 of getting a phone number in its own name (D-693); this
 * row says where steps 2 and 3 stand and leads to them.
 */
export function PhoneNumbersNext({ status }: { status: OwnNumbersStatus }) {
  const { session, href } = useClientRealm();
  const from = useFromHere();
  const step = status.step;
  const sentence =
    numberStage(status) !== "journey"
      ? "Add credit first to get your own number."
      : status.business_status === "on_hold"
        ? "On hold. Our team will contact you."
        : status.business_status === "rejected"
          ? "Not approved yet. See what to do."
          : !status.available
            ? status.kyc_status !== "verified"
              ? "Verify your business first."
              : status.business_status === "accepted"
                ? "Approved. We are getting your number."
                : "Next: approval of your business details."
            : step === "ready"
        ? "Approved. You can pick a number now."
        : step === "business_details"
          ? "Next: approval of your business details."
          : step === "price"
            ? "Ready. Numbers are not on sale yet."
            : "Verify your business first.";
  return (
    <SentenceRow
      icon={Phone}
      place="sea"
      plain
      endBelow
      end={
        <Link href={from(href(`/c/${session.orgSlug}/phone-number`))} className={`${TEXT_ACTION} mx-0 max-sm:-ml-2 sm:-mr-2`}>
          Open Phone numbers
        </Link>
      }
    >
      A phone number in your business&apos;s name
      <span className="mt-0.5 block text-meta text-ink-muted">{sentence}</span>
    </SentenceRow>
  );
}
