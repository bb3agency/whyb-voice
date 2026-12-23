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

type Foot = { at: HTMLElement | null; join: () => () => void; busy: boolean; hold: () => () => void };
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
  const [saving, setSaving] = useState(0);
  const hold = useCallback(() => {
    setSaving((n) => n + 1);
    return () => setSaving((n) => n - 1);
  }, []);
  const busy = saving > 0;
  const foot = useMemo(() => ({ at, join, busy, hold }), [at, join, busy, hold]);
  return (
    <Drawer {...drawer} busy={drawer.busy || busy} footer={footer ?? (forms > 0 ? <div ref={setAt} className={ROW} /> : undefined)}>
      <FootContext.Provider value={foot}>{children}</FootContext.Provider>
    </Drawer>
  );
}

/** True while the form in this drawer is being saved: what would swap that form for another waits. */
export function useFormBusy(): boolean {
  return useContext(FootContext)?.busy ?? false;
}

/** A form's buttons: at the foot of a `FootedDrawer`, or in place under the form anywhere else.
 *  The submit names its form (`form={id}`), because at the foot it stands outside it.
 *  `problem` is what the last press came to. It stands over the buttons, where the person who
 *  pressed one is looking: at the end of a long form it is off the screen. */
export function FormFoot({
  problem,
  busy = false,
  children,
}: {
  problem?: ReactNode;
  /** This form's save is being sent: the drawer stays until it is answered (`Drawer`'s `busy`). */
  busy?: boolean;
  children: ReactNode;
}) {
  const foot = useContext(FootContext);
  const join = foot?.join;
  useEffect(() => join?.(), [join]);
  const hold = foot?.hold;
  useEffect(() => (busy ? hold?.() : undefined), [busy, hold]);
  const row = (
    <>
      {problem ? <div className="mb-1 max-h-[40dvh] basis-full overflow-y-auto text-left">{problem}</div> : null}
      {children}
    </>
  );
  if (!foot) return <div className={`mt-6 ${ROW}`}>{row}</div>;
  // No place yet, or the drawer is asking about unsaved words there.
  return foot.at ? createPortal(row, foot.at) : null;
}
