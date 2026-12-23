"use client";

/**
 * What Meta's window asks a new business, one screen at a time, each drawn beside what to do in
 * it. The owner reads it before pressing Connect, or turns its pages while the window is open.
 *
 * Drawn after Meta's own pictures of Embedded Signup v4 (developers.facebook.com/documentation/
 * business-messaging/whatsapp/embedded-signup/default-flow, updated 4 Dec 2026). Start, Add your
 * number and Choose your business were corrected against the real window, and the last page is the
 * Billing & payments page of a real account (both 20 Dec 2026). Meta changes these screens: redraw
 * a page when its wording moves.
 *
 * It must not be taken for the real window: nothing in a drawing can be pressed, each is
 * captioned as an example, it carries no Meta or Facebook logo, and the Facebook sign-in page is
 * described in words and never drawn. The colours are this site's own, so it follows dark mode.
 */

import { ArrowLeftRight, Briefcase, Check, ChevronDown, MessageCircle, MessagesSquare } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { SECONDARY_BUTTON_SM } from "@/components/ui";

/** What the owner typed on our screen, which opens Meta's window already filled in. */
export type GuideBusiness = { name: string; email: string; website: string };

type Page = {
  id: string;
  title: string;
  /** What to do, in order. Line N is the mark N on the drawing. */
  todo: string[];
  note?: string;
  caption?: string;
  draw: (business: GuideBusiness) => ReactNode;
};

/** The number that ties a line of the instructions to its place on the drawing. */
function Mark({ n }: { n: number }) {
  return (
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-[0.75rem] font-semibold tabular-nums text-surface">
      {n}
    </span>
  );
}

function Field({ label, children, mark, list = false }: { label?: string; children?: ReactNode; mark?: number; list?: boolean }) {
  return (
    <div className="space-y-1">
      {label && <p className="font-semibold">{label}</p>}
      <div className="flex items-center gap-1.5">
        <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-line px-2">
          <span className="min-w-0 flex-1 truncate">{children}</span>
          {list && <ChevronDown className="h-3 w-3 shrink-0" />}
        </div>
        {mark && <Mark n={mark} />}
      </div>
    </div>
  );
}

function Radio({ on = false, children }: { on?: boolean; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`h-3.5 w-3.5 rounded-full border ${on ? "border-4 border-info" : "border-ink-faint"}`} />
      {children}
    </span>
  );
}

function Row({ icon, title, sub }: { icon: ReactNode; title: string; sub: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink/[0.06] [&>svg]:h-3.5 [&>svg]:w-3.5">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-semibold">{title}</span>
        <span className="block truncate text-ink-muted">{sub}</span>
      </span>
    </div>
  );
}

/** Meta's window around one screen: its heading, its own progress, and the button to press. */
function Screen({
  title,
  sub,
  at,
  press,
  mark,
  other = "Back",
  terms,
  scrolls = false,
  children,
}: {
  title: string;
  sub?: string;
  /** Which of Meta's three dots is being filled in. Its first and last screens have none. */
  at?: 0 | 1 | 2;
  press: string;
  mark: number;
  /** The button beside it. Meta's last screen has none. */
  other?: string | null;
  /** What pressing on agrees to, where Meta says so on the screen. */
  terms?: { text: string; mark: number };
  /** Longer than Meta's window: cut off above the buttons, as Meta's own is until scrolled. */
  scrolls?: boolean;
  children?: ReactNode;
}) {
  return (
    <>
      <div className="flex items-center gap-2 border-b border-line bg-surface-muted px-3 py-2 font-semibold">
        Meta <ArrowLeftRight className="h-3 w-3 text-ink-muted" /> WHYB Voice
      </div>
      <div className="flex min-h-0 flex-1">
        {at !== undefined && (
          <div className="flex w-8 shrink-0 flex-col items-center gap-2.5 bg-info-soft pt-3.5">
            {[0, 1, 2].map((dot) => (
              <span
                key={dot}
                className={`flex h-3.5 w-3.5 items-center justify-center rounded-full ${
                  dot < at ? "bg-success text-surface" : dot === at ? "border-2 border-info" : "border-2 border-ink-faint"
                }`}
              >
                {dot < at && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
              </span>
            ))}
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-3 p-3">
          <div>
            <p className="text-body font-semibold leading-snug [overflow-wrap:anywhere]">{title}</p>
            {sub && <p className="text-ink-muted">{sub}</p>}
          </div>
          {scrolls ? <div className="min-h-0 flex-1 overflow-hidden">{children}</div> : children}
          {terms && (
            <div className="mt-auto flex items-center gap-1.5 border-t border-line pt-2">
              <p className="min-w-0 flex-1 text-ink-muted">{terms.text}</p>
              <Mark n={terms.mark} />
            </div>
          )}
          <div className={`${terms ? "" : "mt-auto"} flex items-center justify-end gap-1.5 ${scrolls ? "-mx-3 border-t border-line px-3 pt-3" : "pt-1"}`}>
            {other && <span className="rounded-md border border-line px-2.5 py-1 font-semibold">{other}</span>}
            <span className="rounded-md bg-info px-2.5 py-1 font-semibold text-surface">{press}</span>
            <Mark n={mark} />
          </div>
        </div>
      </div>
    </>
  );
}

const PAGES: Page[] = [
  {
    id: "allow",
    title: "Start",
    todo: ["Read Meta's terms.", "Press Continue to agree."],
    draw: () => (
      <Screen
        title="Seamlessly connect your account to WHYB Voice"
        sub="This onboarding process will walk you through registering and connecting your business account to your partner."
        press="Continue"
        mark={2}
        other="Cancel"
        terms={{
          text: "By continuing, you agree to the WhatsApp Business Platform Cloud API Terms and the Meta Terms for WhatsApp Business Platform.",
          mark: 1,
        }}
      >
        <p className="font-semibold">You&rsquo;ll be able to:</p>
        <Row icon={<MessagesSquare />} title="Communicate with customers at scale" sub="Send and receive messages" />
      </Screen>
    ),
  },
  {
    id: "number",
    title: "Add your number",
    todo: ["Leave this list as it is.", "Choose IN +91, then type your number.", "Choose Text message.", "Press Next."],
    note: "The number must not be on WhatsApp yet.",
    draw: () => (
      <Screen
        title="Add your WhatsApp phone number"
        sub="Choose how you want to be identified when sending messages."
        at={0}
        press="Next"
        mark={4}
      >
        <div className="space-y-1.5">
          <Field label="Phone number" list mark={1}>
            You don&rsquo;t have any existing phone numbers. Create a new one.
          </Field>
          <div className="flex items-center gap-1.5">
            <div className="flex h-7 min-w-0 flex-1 items-center rounded-md border border-line">
              <span className="flex items-center gap-1 border-r border-line px-2">
                IN +91 <ChevronDown className="h-3 w-3" />
              </span>
              <span className="truncate px-2 tabular-nums">98765 43210</span>
            </div>
            <Mark n={2} />
          </div>
        </div>
        <div className="space-y-1.5">
          <p className="font-semibold">Choose how you would like to verify your number</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Radio on>Text message</Radio>
            <Mark n={3} />
            <Radio>Phone call</Radio>
          </div>
        </div>
      </Screen>
    ),
  },
  {
    id: "code",
    title: "Type the code",
    todo: ["Type the 6 digits Meta sent to that number.", "Press Next."],
    note: "No code? Choose Phone call, then Resend code.",
    draw: () => (
      <Screen title="Verify your phone number" sub="We sent a code to +91 98765 43210" at={1} press="Next" mark={2}>
        <div className="space-y-1.5">
          <p className="font-semibold">Verification code</p>
          <div className="flex items-center gap-1">
            {["4", "1", "7", "", "", ""].map((digit, i) => (
              <span
                key={i}
                className="flex h-7 w-6 items-center justify-center rounded-md border border-line font-semibold tabular-nums"
              >
                {digit}
              </span>
            ))}
            <span className="ml-0.5 flex">
              <Mark n={1} />
            </span>
          </div>
          <p className="text-info">Resend code</p>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <Radio on>Text message</Radio>
          <Radio>Phone call</Radio>
        </div>
      </Screen>
    ),
  },
  {
    id: "business",
    title: "Choose your business",
    todo: ["New to Meta? Leave both lists on Create.", "Read Meta's terms.", "Press Next."],
    note: "Already have a business on Meta? Pick it here.",
    draw: () => (
      <Screen
        title="Select the business assets to share with WHYB Voice"
        sub="You can use existing assets or create new ones."
        at={1}
        press="Next"
        mark={3}
        terms={{
          text: "By creating a new WhatsApp account and Business portfolio, you agree to the Meta Terms for WhatsApp Business Platform, the Meta Commercial Terms, and the Meta Terms of Service.",
          mark: 2,
        }}
      >
        <Field label="Business portfolio" list mark={1}>
          Create a business portfolio
        </Field>
        <Field label="WhatsApp account" list mark={1}>
          Create a WhatsApp account
        </Field>
      </Screen>
    ),
  },
  {
    id: "details",
    title: "Check your details",
    todo: ["Check your name and email.", "Choose a category. Scroll down and choose India.", "Press Next."],
    note: "Currency: choose Indian rupee. It cannot be changed later.",
    draw: ({ name, email, website }) => (
      <Screen title="Enter business information for new assets" at={2} press="Next" mark={3} scrolls>
        <div className="space-y-2">
          <Field label="Name" mark={1}>
            {name || "Your business name"}
          </Field>
          <Field label="Email">{email || "you@example.com"}</Field>
          <Field label="Category" list mark={2}>
            Choose a business category
          </Field>
          <Field label="Country" list>
            India
          </Field>
          <Field label="Website">{website}</Field>
          <Field label="Time zone" list>
            (GMT+05:30) Asia/Kolkata
          </Field>
        </div>
      </Screen>
    ),
  },
  {
    id: "review",
    title: "Confirm",
    todo: ["Read what you share with us.", "Press Confirm."],
    note: "You can remove our access any time.",
    draw: ({ name }) => (
      <Screen title="Review what you'll share with WHYB Voice" press="Confirm" mark={2}>
        <div className="flex items-start gap-1.5">
          <div className="min-w-0 flex-1 space-y-2">
            <Row icon={<Briefcase />} title="Business" sub={name || "Your business name"} />
            <Row icon={<MessageCircle />} title="WhatsApp account" sub={name || "Your business name"} />
            <Row icon={<MessagesSquare />} title="Messaging account" sub={name || "Your business name"} />
          </div>
          <Mark n={1} />
        </div>
      </Screen>
    ),
  },
  {
    id: "done",
    title: "Finish",
    todo: ["Press Continue to feature setup."],
    note: "Don't close the window before this. Nothing would connect.",
    draw: ({ name }) => (
      <Screen
        title="Your account is connected to WHYB Voice"
        press="Continue to feature setup"
        mark={1}
        other={null}
      >
        <p className="font-semibold">Assets successfully created</p>
        <Row icon={<Briefcase />} title={name || "Your business name"} sub="Business" />
        <Row icon={<MessageCircle />} title={name || "Your business name"} sub="WhatsApp account" />
      </Screen>
    ),
  },
  {
    id: "money",
    title: "Then add money in Meta",
    todo: ["Press Add funds and pay by UPI or card."],
    note: "We give you the button once you're connected.",
    caption: "Example of Meta's payment page.",
    draw: () => (
      <>
        <div className="border-b border-line bg-surface-muted px-3 py-2 font-semibold">Billing &amp; payments</div>
        <div className="flex-1 space-y-3 p-3">
          <div className="space-y-2 rounded-md border border-line p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Available funds</span>
              <span className="flex items-center gap-1.5">
                <span className="rounded-md border border-line px-2.5 py-1 font-semibold">Add funds</span>
                <Mark n={1} />
              </span>
            </div>
            <p className="text-heading tabular-nums">₹0.00</p>
            <div className="border-t border-line pt-2">
              <p className="font-semibold">How you&rsquo;ll pay</p>
              <p className="text-ink-muted">If funds run out, your messages will stop sending.</p>
            </div>
          </div>
        </div>
      </>
    ),
  },
];

export function MetaGuide({ business }: { business: GuideBusiness }) {
  const [index, setIndex] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) heading.current?.focus({ preventScroll: true });
  }, [index]);
  const go = (to: number) => {
    moved.current = true;
    setIndex(to);
  };
  const page = PAGES[index];

  return (
    <section aria-label="What Meta asks you" className="space-y-3">
      <div>
        <h3 className="text-body font-semibold text-ink">What Meta asks you</h3>
        <p className="mt-1 text-body text-ink-muted">
          Sign in to Facebook. Check the address says facebook.com.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-[minmax(0,1fr)_20.5rem]">
        {/* Every drawing is one height with the buttons right under it, so Next never moves. */}
        <div className="min-w-0 space-y-3 sm:order-last">
          <figure>
            <div
              aria-hidden
              className="flex h-[24rem] select-none flex-col overflow-hidden rounded-card border border-line bg-surface text-[0.75rem] leading-snug text-ink"
            >
              {page.draw(business)}
            </div>
            <figcaption className="mt-2 text-meta text-ink-muted">
              {page.caption ?? "Example of Meta's window."} You fill in the real one.
            </figcaption>
          </figure>
          <div className="flex gap-2">
            <button type="button" className={SECONDARY_BUTTON_SM} disabled={index === 0} onClick={() => go(index - 1)}>
              Back
            </button>
            <button
              type="button"
              className={SECONDARY_BUTTON_SM}
              disabled={index === PAGES.length - 1}
              onClick={() => go(index + 1)}
            >
              Next step
            </button>
          </div>
        </div>
        <div className="min-w-0 space-y-3">
          <div>
            <p className="text-meta tabular-nums text-ink-muted">
              Step {index + 1} of {PAGES.length}
            </p>
            <h4 ref={heading} tabIndex={-1} className="text-heading text-ink focus-visible:outline-none">
              {page.title}
            </h4>
          </div>
          <ol className="space-y-2">
            {page.todo.map((line, i) => (
              <li key={line} className="flex gap-2 text-body text-ink">
                <span aria-hidden className="flex">
                  <Mark n={i + 1} />
                </span>
                <span className="min-w-0">{line}</span>
              </li>
            ))}
          </ol>
          {page.note && <p className="text-body text-ink-muted">{page.note}</p>}
        </div>
      </div>
    </section>
  );
}
