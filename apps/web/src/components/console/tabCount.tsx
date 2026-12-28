/** How many are under a tab, in a small circle of its own colour: one mark for both consoles. The
 *  space before it is for a screen reader, which reads "Leads 12". */
export function TabCount({ value }: { value: number }) {
  return (
    <>
      {" "}
      <span
        data-place="festival"
        className="ml-2 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-(--place-tint) px-1.5 text-meta leading-none font-semibold tabular-nums text-(--place) [[aria-current=page]>&]:bg-surface [[aria-selected=true]>&]:bg-surface"
      >
        {value > 99 ? "99+" : value}
      </span>
    </>
  );
}
