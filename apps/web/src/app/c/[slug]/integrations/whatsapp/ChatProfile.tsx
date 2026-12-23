"use client";

/**
 * How a customer sees the business on WhatsApp: the picture, the name, the category and the
 * details, in the order WhatsApp's own business profile puts them. Drawn in this screen's own
 * look rather than WhatsApp's, so it reads as a preview and not as a chat.
 *
 * The same card is drawn while the owner types before connecting and, after it, from what Meta
 * holds. A detail that is missing is said once, at the end, not as a row of blanks.
 */

import { Globe, Mail, MapPin } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { Avatar } from "@/components/ui";
import { WrapAddress } from "@/components/wrapAddress";

export type ChatProfileDetails = {
  name: string | null;
  number: string | null;
  category: string | null;
  about: string | null;
  description: string | null;
  address: string | null;
  email: string | null;
  websites: readonly string[];
};

/** The business's picture, or its initials when there is none or it does not load. */
export function ProfilePicture({
  name,
  url,
  className,
  initialsClassName = "",
}: {
  name: string | null;
  url: string | null;
  className: string;
  initialsClassName?: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!url || broken === url) return <Avatar name={name} className={`${className} ${initialsClassName}`} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- Meta's own address or a picture just chosen; Next would need to fetch it.
    <img
      src={url}
      alt=""
      onError={() => setBroken(url)}
      className={`${className} shrink-0 rounded-full bg-ink/[0.04] object-cover`}
    />
  );
}

/** An address for a picture still in this browser, let go of when it changes. */
export function usePictureUrl(picture: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!picture) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(picture);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [picture]);
  return url;
}

function Line({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span aria-hidden className="mt-0.5 text-ink-muted [&>svg]:h-4 [&>svg]:w-4">
        {icon}
      </span>
      <span className="min-w-0 text-body text-ink [overflow-wrap:anywhere]">{children}</span>
    </li>
  );
}

export function ChatProfile({
  details,
  pictureUrl,
  missing,
}: {
  details: ChatProfileDetails;
  pictureUrl: string | null;
  /** What to say about details that are not there. Left out where they are unknown. */
  missing?: ReactNode;
}) {
  const { name, number, category, about, description, address, email, websites } = details;
  const contact = Boolean(address || email || websites.length);
  return (
    <div
      role="group"
      aria-label="How customers see you"
      className="w-full max-w-sm overflow-hidden rounded-card border border-line bg-surface"
    >
      <div className="flex flex-col items-center gap-1 bg-ink/[0.03] px-4 pb-4 pt-5 text-center">
        <ProfilePicture name={name} url={pictureUrl} className="h-20 w-20" initialsClassName="text-2xl" />
        <p className="mt-2 text-heading text-ink [overflow-wrap:anywhere]">{name || "Your business name"}</p>
        {number && <p className="text-body text-ink-muted tabular-nums">{number}</p>}
        {category && <p className="text-meta text-ink-muted">{category}</p>}
      </div>
      {(about || description || contact || missing) && (
        <div className="space-y-3 px-4 py-4">
          {description && (
            <p className="whitespace-pre-wrap text-body text-ink [overflow-wrap:anywhere]">{description}</p>
          )}
          {contact && (
            <ul className="space-y-2">
              {address && <Line icon={<MapPin />}>{address}</Line>}
              {email && <Line icon={<Mail />}><WrapAddress>{email}</WrapAddress></Line>}
              {websites.map((site) => (
                <Line key={site} icon={<Globe />}>
                  <WrapAddress kind="web">{site}</WrapAddress>
                </Line>
              ))}
            </ul>
          )}
          {about && <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{about}</p>}
          {missing && <p className="text-meta text-ink-muted">{missing}</p>}
        </div>
      )}
    </div>
  );
}
