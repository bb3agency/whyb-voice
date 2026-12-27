"use client";

import { use } from "react";
import Link from "next/link";
import { Compass, Mail, MessageCircle, Phone } from "lucide-react";

import { BuildStamp } from "@/components/UpdateWatcher";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui";
import { accountTourHref } from "@/lib/accountTour";
import { useSupportContact, whatsAppHref } from "@/lib/api/helpContact";
import { useClientRealm } from "@/lib/api/session";
import { SUPPORT_EMAIL } from "@/lib/companyFacts";
import { useMediaQuery } from "@/lib/useMediaQuery";

import { TopicList } from "./TopicList";

/**
 * `/c/{slug}/help`: the eight "How WHYB Voice works" pages (W12.3), opened from Help. It also
 * leads to the tour and to a person, so a phone, whose header has no Help menu, has all of
 * Help here.
 */
export default function HelpIndexPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { session, href } = useClientRealm();
  const contact = useSupportContact(session).data;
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
  ) : contact ? (
    // No number answered yet: a person is still one press away.
    <a href={`mailto:${SUPPORT_EMAIL}`} className={PRIMARY_BUTTON}>
      <Mail aria-hidden className="h-4 w-4" />
      Write to us
    </a>
  ) : null;
  return (
    <>
      <PageTop
        summary={
          <>
            Pip answers anything else.
            {phone && contact?.hours ? <> We answer {contact.hours}.</> : null}
          </>
        }
        actions={
          <>
            <Link href={href(accountTourHref(slug))} className={SECONDARY_BUTTON}>
              <Compass aria-hidden className="h-4 w-4" />
              Show me around
            </Link>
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
    </>
  );
}
