"use client";

import { BookOpen, Bot, Megaphone, PhoneOutgoing, Plus } from "lucide-react";
import type { ComponentType } from "react";

import { Menu, type MenuItem } from "@/components/arc/menu";
import { PlaceIcon } from "@/components/console/placeMark";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { placeOf } from "@/lib/places";
import { say } from "@/lib/words/say";

/**
 * NEW, in the bar over every screen (founder, 26 Dec 2026): the four things an owner starts, each opening
 * the page that starts it. One this person may not start is left out, as its page would only refuse.
 */
export function NewMenu({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const agents = useWriteAccess(session, "org:manage", say("make an agent")).allowed;
  const dispatch = useWriteAccess(session, "leads:dispatch", say("place calls")).allowed;
  const call = useWriteAccess(session, "calls:place", say("place calls")).allowed;
  const teach = useWriteAccess(session, "kb:write", say("teach your agents")).allowed;

  const row = (path: string, label: string, detail: string, Icon: ComponentType<{ className?: string }>): MenuItem => ({
    id: path,
    label,
    detail,
    href: href(`/c/${slug}${path}`),
    icon: (
      <span data-place={placeOf(`/c/${slug}${path}`)} className="flex px-1.5 py-1">
        <PlaceIcon icon={Icon} />
      </span>
    ),
  });
  const items: MenuItem[] = [
    ...(dispatch ? [row("/campaigns/new", say("Campaign"), say("Call a list of people"), Megaphone)] : []),
    ...(call ? [row("/make-a-call", say("Call"), say("Call one person"), PhoneOutgoing)] : []),
    ...(teach ? [row("/knowledge?teach=1", say("Knowledge"), say("Teach your agents"), BookOpen)] : []),
    ...(agents ? [row("/agents/new", say("Agent"), say("Another voice for your business"), Bot)] : []),
  ];
  if (items.length === 0) return null;
  return (
    <Menu
      label={say("Start something new")}
      items={items}
      trigger={
        <button
          type="button"
          // The words are the name where they show; under `lg` the plus stands alone.
          aria-label={say("New")}
          className="press inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-brand-strong pl-2.5 pr-3 text-body font-semibold text-white hover:bg-brand-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 max-lg:w-9 max-lg:justify-center max-lg:px-0 touch:h-11 max-lg:touch:w-11"
        >
          <Plus aria-hidden className="size-4" />
          <span className="max-lg:hidden">{say("New")}</span>
        </button>
      }
    />
  );
}
