"use client";

/**
 * THE HEADER'S HELP MENU (W12.3, W12.4): the "How WHYB Voice works" pages, the account tour, and a
 * person to talk to. Pip has a button of its own beside it. On a phone the account menu holds these.
 *
 * "Talk to us" is offered only once the console holds a support number AND the hours it is
 * answered (`GET /v1/help/contact`): until the founder names who answers, the menu offers
 * our mailbox and no dead line. A WhatsApp chat opens in a new tab so the console
 * stays where it was.
 *
 * The tour starts on the Dashboard (`AccountTour`), so its entry is a link there; closing it gives
 * focus back to this button.
 */

import { CircleHelp, Compass, Mail, MessageCircle, Phone } from "lucide-react";

import { Menu, type MenuItem } from "@/components/arc/menu";
import { useSupportContact, whatsAppHref } from "@/lib/api/helpContact";
import { useClientRealm } from "@/lib/api/session";
import { accountTourHref } from "@/lib/accountTour";
import { SUPPORT_EMAIL } from "@/lib/companyFacts";
import { say } from "@/lib/words/say";

export const HELP_LABEL = () => say("Help");

/** What Help offers, for this menu and for the account menu of a phone. */
export function useHelpItems(slug: string): MenuItem[] {
  const { session, href } = useClientRealm();
  const contact = useSupportContact(session).data;

  const items: MenuItem[] = [
    { id: "pages", label: say("How WHYB Voice works"), icon: <CircleHelp className="h-4 w-4" />, href: href(`/c/${slug}/help`) },
    { id: "tour", label: say("Show me around"), icon: <Compass className="h-4 w-4" />, href: href(accountTourHref(slug)) },
  ];
  if (contact?.available && contact.phone) {
    const phone = contact.phone;
    items.push(
      {
        id: "whatsapp",
        label: say("Talk to us on WhatsApp"),
        icon: <MessageCircle className="h-4 w-4" />,
        hint: contact.hours ?? undefined,
        separated: true,
        onSelect: () => window.open(whatsAppHref(phone), "_blank", "noopener,noreferrer"),
      },
      {
        id: "call",
        label: say("Call us"),
        icon: <Phone className="h-4 w-4" />,
        hint: contact.hours ?? undefined,
        onSelect: () => {
          window.location.href = `tel:${phone}`;
        },
      },
    );
  } else if (contact) {
    items.push({
      id: "write",
      label: say("Write to us"),
      icon: <Mail className="h-4 w-4" />,
      hint: SUPPORT_EMAIL,
      separated: true,
      onSelect: () => {
        window.location.href = `mailto:${SUPPORT_EMAIL}`;
      },
    });
  }

  return items;
}

export function HelpMenu({ slug }: { slug: string }) {
  const items = useHelpItems(slug);
  return (
    <Menu
      label={HELP_LABEL()}
      items={items}
      trigger={
        <button
          type="button"
          aria-label={HELP_LABEL()}
          title={HELP_LABEL()}
          className="press relative flex h-9 w-9 items-center justify-center rounded-[10px] text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 data-[state=open]:bg-ink/[0.04] data-[state=open]:text-ink touch:h-11 touch:w-11"
        >
          <CircleHelp aria-hidden className="size-4.75" />
        </button>
      }
    />
  );
}
