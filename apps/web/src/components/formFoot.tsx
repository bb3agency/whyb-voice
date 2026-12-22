"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { Drawer } from "@/components/console/drawer";

type Foot = { at: HTMLElement | null; join: () => () => void };
const FootContext = createContext<Foot | null>(null);

/** The buttons at the right, and the main one's reason for waiting on a line of its own under them. */
const ROW = "flex grow flex-wrap items-center justify-end gap-2 [&>p]:basis-full [&>p]:text-right";

/**
 * A drawer whose body swaps between forms, each drawing its own buttons at the drawer's pinned
 * foot through `FormFoot`. The buttons stay part of the form that owns their state (saving,
 * saved, refused), which `DrawerSubmit` cannot show, and are never scrolled off the screen.
 */
export function FootedDrawer({ children, footer, ...drawer }: ComponentProps<typeof Drawer>) {
  const [at, setAt] = useState<HTMLElement | null>(null);
  const [forms, setForms] = useState(0);
  const join = useCallback(() => {
    setForms((n) => n + 1);
    return () => setForms((n) => n - 1);
  }, []);
  const foot = useMemo(() => ({ at, join }), [at, join]);
  return (
    <Drawer {...drawer} footer={footer ?? (forms > 0 ? <div ref={setAt} className={ROW} /> : undefined)}>
      <FootContext.Provider value={foot}>{children}</FootContext.Provider>
    </Drawer>
  );
}

/** A form's buttons: at the foot of a `FootedDrawer`, or in place under the form anywhere else.
 *  The submit names its form (`form={id}`), because at the foot it stands outside it. */
export function FormFoot({ children }: { children: ReactNode }) {
  const foot = useContext(FootContext);
  const join = foot?.join;
  useEffect(() => join?.(), [join]);
  if (!foot) return <div className={`mt-6 ${ROW}`}>{children}</div>;
  // No place yet, or the drawer is asking about unsaved words there.
  return foot.at ? createPortal(children, foot.at) : null;
}
