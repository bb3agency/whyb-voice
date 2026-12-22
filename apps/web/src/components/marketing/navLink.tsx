"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/**
 * A link of the site's header or its menu, marked while its page is the one on screen, for
 * the eye (`currentClassName`) and for a screen reader (`aria-current`). A page under it
 * counts too, so `/solutions/x` still marks Solutions, and so does a page it covers
 * (`lib/site.navCovers`), marked as an ancestor and not as the page itself.
 */
export function NavLink({
  href,
  covers = [],
  className,
  currentClassName,
  children,
}: {
  href: string;
  covers?: readonly string[];
  className: string;
  currentClassName: string;
  children: ReactNode;
}) {
  const path = usePathname();
  const under = (page: string) => path === page || (path?.startsWith(`${page}/`) ?? false);
  const current = under(href);
  const holds = !current && covers.some(under);
  return (
    <Link
      href={href}
      aria-current={current ? "page" : holds ? "true" : undefined}
      className={`${className} ${current || holds ? currentClassName : ""}`}
    >
      {children}
    </Link>
  );
}
