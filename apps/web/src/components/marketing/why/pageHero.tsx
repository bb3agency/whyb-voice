import type { ReactNode } from "react";

import { LightStage } from "@/components/marketing/lightStage";
import { PILL_LINK, SHELL } from "@/components/marketing/classes";
import { PageActions } from "@/components/marketing/pageShell";
import type { LightName } from "@/lib/light/palettes";

/**
 * The opening of every interior page, in the home page's shape: the subject, one sentence, the
 * way in, and a picture that says it without reading. A `scene` fills the right half on a
 * computer and follows the button on a phone; a `product` is a wide picture on the tray below.
 *
 * The words carry no entrance: a slow phone paints them first.
 */
export function PageHero({
  label,
  title,
  lede,
  actions = true,
  nav,
  scene,
  light = "green",
  product,
}: {
  /** The page's subject in a word or two, above a title that does not name it. */
  label?: string;
  title: string;
  lede: ReactNode;
  /** Off where the page is not selling anything, such as the service status. */
  actions?: boolean;
  /** In-page links, for a page a reader jumps around in. */
  nav?: ReactNode;
  scene?: ReactNode;
  /** The light the scene stands on. */
  light?: LightName;
  product?: ReactNode;
}) {
  const words = (
    <>
      {label ? <p className="mb-2 text-base text-ink-muted">{label}</p> : null}
      <h1 className="max-w-2xl text-[length:clamp(2rem,9vw,2.75rem)] leading-[1.08] font-normal tracking-[-0.02em] text-balance text-ink lg:text-5xl">
        {title}
      </h1>
      <p className="mt-4 max-w-lg text-lg leading-7 text-pretty text-ink-muted">{lede}</p>
      {actions ? <PageActions className="mt-7" /> : null}
    </>
  );
  if (scene) {
    return (
      <section>
        <div className={`${SHELL} px-0! sm:px-0!`}>
          <div className="grid grid-cols-1 lg:min-h-[34rem] lg:grid-cols-2">
            <div className="flex flex-col justify-center px-4 pt-10 pb-8 sm:px-8 lg:py-12">{words}</div>
            <LightStage light={light}>{scene}</LightStage>
          </div>
          {nav ? <div className="border-t border-line px-4 py-5 sm:px-8">{nav}</div> : null}
        </div>
      </section>
    );
  }
  return (
    <section>
      <div className={`${SHELL} pt-10 pb-10 lg:pt-20 lg:pb-14`}>
        {words}
        {nav ? <div className="mt-8">{nav}</div> : null}
        {product ? (
          <div className="mt-10 overflow-hidden rounded-2xl border border-line bg-app p-3 sm:p-8 lg:mt-14">{product}</div>
        ) : null}
      </div>
    </section>
  );
}

/** The in-page links a hero carries: one row of pills, wrapping on a phone. */
export function JumpLinks({ links }: { links: readonly { href: string; label: string }[] }) {
  return (
    <nav aria-label="On this page">
      <ul className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden">
        {links.map(({ href, label }) => (
          <li key={href}>
            <a href={href} className={`${PILL_LINK} whitespace-nowrap`}>
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
