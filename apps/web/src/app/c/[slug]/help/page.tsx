"use client";

import { use, useState } from "react";
import { Compass, MessageCircle, Phone } from "lucide-react";

import { BuildStamp } from "@/components/UpdateWatcher";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui";
import { ACCOUNT_TOUR_STEPS } from "@/lib/accountTour";
import { useSupportContact, whatsAppHref } from "@/lib/api/helpContact";
import { useClientRealm } from "@/lib/api/session";
import { useMediaQuery } from "@/lib/useMediaQuery";

import { TopicList } from "./TopicList";
import { TourLayer } from "../agents/[agentId]/tour/AgentTour";

/**
 * `/c/{slug}/help`: the eight "How WHYB Voice works" pages (W12.3), opened from Help. It also
 * holds the tour and the way to a person, so a phone, whose header has no Help menu, has
 * all of Help here.
 */
export default function HelpIndexPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { session } = useClientRealm();
  const contact = useSupportContact(session).data;
  const [step, setStep] = useState<number | null>(null);
  const phone = contact?.available ? contact.phone : null;
  const narrow = useMediaQuery("(max-width: 39.99rem)");
  const contactButtons = phone ? (
    <>
      <a href={`tel:${phone}`} className={SECONDARY_BUTTON}>
        <Phone aria-hidden className="h-4 w-4" />
        Call us
      </a>
      <a href={whatsAppHref(phone)} target="_blank" rel="noopener noreferrer" className={PRIMARY_BUTTON}>
        <MessageCircle aria-hidden className="h-4 w-4" />
        Talk to us on WhatsApp
      </a>
    </>
  ) : null;
  return (
    <>
      <PageTop
        summary={
          <>
            Short answers. Pip answers anything else.
            {phone && contact?.hours ? <> We answer {contact.hours}.</> : null}
          </>
        }
        actions={
          <>
            <button type="button" onClick={() => setStep(0)} className={SECONDARY_BUTTON}>
              <Compass aria-hidden className="h-4 w-4" />
              Show me around
            </button>
            {narrow ? null : contactButtons}
          </>
        }
      />
      <PageStack>
        <Panel>
          <TopicList slug={slug} />
        </Panel>
        {/* On a phone the answers come first, and the way to a person under them. */}
        {narrow && contactButtons ? (
          <div className="flex flex-col gap-2 *:justify-center">{contactButtons}</div>
        ) : null}
        {/* A phone has no sidebar foot to read it from, and support asks for it. */}
        <BuildStamp />
      </PageStack>
      {step !== null && <TourLayer steps={ACCOUNT_TOUR_STEPS} step={step} onStep={setStep} onClose={() => setStep(null)} />}
    </>
  );
}
