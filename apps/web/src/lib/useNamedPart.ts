import { useEffect, useRef } from "react";

/**
 * Tells a page which of its parts the address names (`#answers-hours`): once it has drawn them, and
 * when a link on the page itself is pressed. The page opens the part and this brings it into view;
 * the browser's own jump comes before a part that waits for its data, and a fold stays shut for it.
 */
export function useNamedPart(ready: boolean, onNamed: (id: string) => void): void {
  const named = useRef(onNamed);
  useEffect(() => {
    named.current = onNamed;
  });
  useEffect(() => {
    if (!ready) return undefined;
    const go = () => {
      const id = window.location.hash.slice(1);
      if (!id) return;
      named.current(id);
      document.getElementById(id)?.scrollIntoView?.({ block: "start" });
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, [ready]);
}
