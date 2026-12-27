"use client";

/**
 * THE action menu, on `@radix-ui/react-dropdown-menu`: the APG menu-button pattern (arrow
 * keys that skip disabled items and wrap, Home/End, type-ahead, Escape back to the
 * trigger, Tab closes) with collision-aware placement, portalled on the `z-popover` layer.
 *
 * It replaces the hand-rolled `console/rowMenu.tsx`, whose keyboard model was right but
 * whose panel sat on `z-dropdown`, under any drawer or dialog it was opened from. It is
 * non-modal (`modal={false}`): a modal menu would hide the rest of the page from assistive
 * tech, toasts included, and fight the focus trap of a dialog it opens inside.
 *
 * - `Menu` takes any trigger element (a split button's chevron, a header "More").
 * - `RowMenu` is the ⋯ button on one row of a list, named for the row.
 */

import Link from "next/link";
import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { LoaderCircle, MoreHorizontal } from "lucide-react";
import clsx from "clsx";

import { AnchorAt } from "./anchorAt";
import { FLOATING_PANEL } from "./popover";
import { say } from "@/lib/words/say";

export type MenuItem = {
  id: string;
  label: string;
  /** Runs on choose. Omit when `href` is given. */
  onSelect?: () => void;
  /** Navigates instead. In-realm callers pass the result of `href()` from the realm. */
  href?: string;
  /** A destructive action: red text. Still confirm it where it is irreversible. */
  tone?: "danger";
  disabled?: boolean;
  /**
   * Why it is disabled, or a short qualifier, shown on the right. It DESCRIBES the item
   * rather than naming it, so a screen reader hears "Release" and then why.
   */
  hint?: string;
  /** A quiet second line under the label: what choosing it does. Read out as its description. */
  detail?: string;
  /** The item's accessible name, when the visible label leans on what is around it. */
  ariaLabel?: string;
  icon?: ReactNode;
  /** Draws a separator above this item, to group what follows. */
  separated?: boolean;
};

/** Kept for the callers that named the old module's type. */
export type RowMenuItem = MenuItem;

const ITEM =
  "flex min-h-9 w-full cursor-default select-none items-center gap-2.5 rounded-[7px] px-2.5 text-left text-body outline-none data-[highlighted]:bg-ink/[0.06] data-[disabled]:text-ink-faint touch:min-h-11";

type TriggerProps = HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLElement> };

export function Menu({
  trigger,
  items,
  label,
  align = "end",
  side = "bottom",
  heading,
}: {
  /** Over the items: whose menu it is. Never a control. */
  heading?: ReactNode;
  /** A single focusable element; it becomes the menu button. */
  trigger: ReactElement;
  /** A function is asked only while the menu is open, for a list with a menu on every row. */
  items: MenuItem[] | (() => MenuItem[]);
  /** The menu's accessible name: "Actions for Reception". */
  label: string;
  align?: "start" | "center" | "end";
  side?: "top" | "bottom";
}) {
  const [open, setOpen] = useState(false);
  // Radix's parts are here from the moment somebody reaches for the button (`AnchorAt`): before the key that
  // opens it, which is how Radix knows to put the keyboard on the first item.
  const [reached, setReached] = useState(false);
  const reach = () => setReached(true);
  // Opened by a key on a button that had the focus before this page answered, so nobody "reached" it.
  const keyFirst = useRef(false);
  const contentId = useId();
  const own = trigger.props as TriggerProps;
  const button = useRef<HTMLElement | null>(null);
  const ownRef = own.ref;
  const hold = useCallback(
    (node: HTMLElement | null) => {
      button.current = node;
      if (typeof ownRef === "function") return ownRef(node);
      if (ownRef) ownRef.current = node;
      return undefined;
    },
    [ownRef],
  );
  // Opens as Radix's own trigger does: on pointerdown and on Enter/Space/ArrowDown, never on a bare
  // `click`. A click with no pointer press before it is what a screen reader's virtual cursor and
  // voice control send, so that click toggles the menu too; a real pointer's click is
  // ignored, since its pointerdown already did.
  const pressed = useRef(false);
  const toggle = () => {
    reach();
    setOpen((was) => !was);
  };
  const props: TriggerProps & { type?: "button"; "data-state": string } = {
    type: "button",
    "aria-haspopup": "menu",
    "aria-expanded": open,
    "aria-controls": open ? contentId : undefined,
    ...own,
    "data-state": open ? "open" : "closed",
    ref: hold,
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      own.onPointerEnter?.(event);
      reach();
    },
    onFocus: (event) => {
      own.onFocus?.(event);
      reach();
    },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      own.onPointerDown?.(event);
      pressed.current = true;
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey) return;
      toggle();
      // The menu takes the focus, not the button it hangs from.
      if (!open) event.preventDefault();
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      own.onKeyDown?.(event);
      if (event.defaultPrevented || !["Enter", " ", "ArrowDown"].includes(event.key)) return;
      keyFirst.current = !reached;
      reach();
      if (event.key === "ArrowDown") setOpen(true);
      else toggle();
      event.preventDefault();
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      own.onClick?.(event);
      if (!pressed.current) toggle();
      pressed.current = false;
    },
  };
  return (
    <>
      {cloneElement(trigger, props)}
      {reached ? (
        <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
          <DropdownMenu.Trigger asChild>
            <AnchorAt at={button} />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              id={contentId}
              aria-label={label}
              // Radix labels the menu by its trigger; `label` is the more specific name.
              aria-labelledby={undefined}
              align={align}
              side={side}
              sideOffset={4}
              collisionPadding={8}
              loop
              className={clsx(
                FLOATING_PANEL,
                "max-h-(--radix-dropdown-menu-content-available-height) w-max min-w-(--radix-dropdown-menu-trigger-width) *:min-w-46 max-w-[calc(100vw-1rem)] overflow-y-auto p-1",
              )}
            >
              {heading ? <div className="border-b border-line px-2.5 pb-2.5 pt-1.5 mb-1">{heading}</div> : null}
              <MenuRows items={items} menuId={contentId} keyFirst={keyFirst} />
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      ) : null}
    </>
  );
}

/** Drawn only while the menu is open. */
function MenuRows({
  items,
  menuId,
  keyFirst,
}: {
  items: MenuItem[] | (() => MenuItem[]);
  menuId: string;
  keyFirst: RefObject<boolean>;
}) {
  // Radix came too late to see the key and leaves the focus on the menu itself: the first item takes it from there.
  useEffect(() => {
    if (!keyFirst.current) return undefined;
    const timer = window.setTimeout(() => {
      keyFirst.current = false;
      document.getElementById(menuId)?.querySelector<HTMLElement>('[role="menuitem"]:not([data-disabled])')?.focus();
    });
    return () => window.clearTimeout(timer);
  }, [keyFirst, menuId]);
  const list = typeof items === "function" ? items() : items;
  const keepIconRoom = list.some((each) => each.icon);
  return list.map((item) => <MenuRow key={item.id} item={item} keepIconRoom={keepIconRoom} />);
}

function MenuRow({ item, keepIconRoom }: { item: MenuItem; keepIconRoom: boolean }) {
  const uid = useId();
  const hintId = item.hint ? `${uid}-hint` : undefined;
  const detailId = item.detail ? `${uid}-detail` : undefined;
  const body = (
    <>
      {keepIconRoom && (
        <span aria-hidden className="min-w-4 shrink-0 text-ink-faint">
          {item.icon}
        </span>
      )}
      {item.detail ? (
        <span className="min-w-0 flex-1">
          <span className="block break-words font-emphasis">{item.label}</span>
          <span id={detailId} className="block text-meta text-ink-muted">
            {item.detail}
          </span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 break-words">{item.label}</span>
      )}
      {item.hint && (
        <span id={hintId} className="shrink-0 text-meta text-ink-faint">
          {item.hint}
        </span>
      )}
    </>
  );
  const common = {
    disabled: item.disabled,
    "aria-label": item.ariaLabel ?? (item.hint || item.detail ? item.label : undefined),
    "aria-describedby": hintId ?? detailId,
    className: clsx(ITEM, item.detail && "py-1.5", !item.disabled && item.tone === "danger" ? "text-danger" : "text-ink"),
  };
  return (
    <>
      {item.separated && <DropdownMenu.Separator className="my-1 h-px bg-line" />}
      {item.href && !item.disabled ? (
        <DropdownMenu.Item asChild {...common} onSelect={item.onSelect}>
          <Link href={item.href}>{body}</Link>
        </DropdownMenu.Item>
      ) : (
        <DropdownMenu.Item {...common} onSelect={item.onSelect}>
          {body}
        </DropdownMenu.Item>
      )}
    </>
  );
}

/**
 * THE ROW'S "MORE" MENU — the secondary actions on one row of a list (archive, rename,
 * open the record), behind a ⋯ button so the row itself stays one target (UX-DOCTRINE §4).
 *
 * `label` names the row: the button reads "More actions for Reception", because a table
 * of buttons all called "More" cannot be told apart. Items that would be refused are
 * shown disabled with their reason as the hint rather than hidden. On a phone the same
 * actions can also sit behind a swipe (`SwipeActions`); this menu stays as their
 * keyboard and desktop route.
 */
export function RowMenu({
  label,
  items,
  align = "end",
  busy = false,
  className = "",
}: {
  /** The row's name: "Reception" → "More actions for Reception". */
  label: string;
  items: MenuItem[] | (() => MenuItem[]);
  align?: "start" | "end";
  /** An action chosen here is still working: the dots become a spinner, since the menu has closed. */
  busy?: boolean;
  className?: string;
}) {
  return (
    <Menu
      label={say("Actions for {label}", { label })}
      items={items}
      align={align}
      trigger={
        <button
          type="button"
          aria-label={say("More actions for {label}", { label })}
          aria-busy={busy || undefined}
          className={clsx(
            "press relative z-raised inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand data-[state=open]:bg-ink/[0.06] data-[state=open]:text-ink touch:h-11 touch:w-11",
            // Where it ends a row, its dots stand on the row's edge rather than its empty padding. Not in
            // the corner of a phone's card, which already stands on that edge.
            align === "end" && "last:-mr-2 touch:last:-mr-3 max-sm:[td_&]:mr-0!",
            className,
          )}
        >
          {busy ? (
            <LoaderCircle aria-hidden className="h-4 w-4 motion-safe:animate-spin" />
          ) : (
            <MoreHorizontal aria-hidden className="h-4 w-4" />
          )}
        </button>
      }
    />
  );
}
