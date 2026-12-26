"use client";

import { useEffect } from "react";

/**
 * THE CONSOLE GOES ON WORKING WHILE THE BROWSER TRANSLATES IT.
 *
 * Chrome offers to put an English page into Telugu or Hindi, and does it by taking each text node out
 * and standing a `<font>` with the translated words in its place. React keeps the node it made: the
 * next time it moves or removes one, `removeChild` or `insertBefore` throws and the whole screen
 * stops, and a figure it changes goes on showing the old one (facebook/react issue 11538, open since
 * 2017; the React team leaves it to the page).
 *
 * So this remembers what stands for which node. React's own calls then reach the words on the
 * screen, and a node whose text changed is put back with the new text for the browser to translate
 * again. Marking the page `translate="no"` would end the fault by taking the translation away from
 * the people who need it.
 *
 * Nothing is changed in a page nobody translates: three methods are replaced when the first
 * `<font>` takes a text's place, and even then act only on a node the browser translated.
 */
const standsFor = new WeakMap<Node, ChildNode>();
let watching: MutationObserver | null = null;
let translated = false;

const isFont = (node: Node | null | undefined): node is HTMLElement => node instanceof HTMLElement && node.tagName === "FONT";

function read(records: MutationRecord[]): void {
  for (const record of records) {
    if (record.type === "characterData") {
      const now = standsFor.get(record.target);
      if (!now?.parentNode) continue;
      standsFor.delete(record.target);
      now.replaceWith(record.target);
      continue;
    }
    for (const gone of record.removedNodes) {
      if (gone.nodeType !== Node.TEXT_NODE || gone.isConnected) continue;
      // Exchanged in one step, or the new words put beside the old before those were taken out.
      const font = [...record.addedNodes, record.previousSibling, record.nextSibling].find(isFont);
      if (!font) continue;
      standsFor.set(gone, font);
      watching?.observe(gone, { characterData: true });
      if (!translated) goOnWorking();
    }
  }
}

/** The child of `parent` that holds or stands for `node`, or null where the browser left none. */
function childFor(parent: Node, node: Node): ChildNode | null {
  read(watching?.takeRecords() ?? []);
  for (let at: Node | null | undefined = standsFor.get(node) ?? node; at; at = at.parentNode) {
    if (at.parentNode === parent) return at as ChildNode;
    if (at !== node && !isFont(at)) return null;
  }
  return null;
}

/** A node put in a new place takes its translated words from the old one, or they would stand twice. */
function leaveOldPlace(node: Node): void {
  const old = standsFor.get(node);
  if (!old || node.isConnected) return;
  standsFor.delete(node);
  old.remove();
}

function goOnWorking(): void {
  translated = true;
  const { removeChild, insertBefore, appendChild } = Node.prototype;
  Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode === this) return removeChild.call(this, child) as T;
    const there = childFor(this, child);
    if (there) removeChild.call(this, there);
    return child;
  };
  Node.prototype.insertBefore = function <T extends Node>(this: Node, node: T, before: Node | null): T {
    const at = before && before.parentNode !== this ? childFor(this, before) : before;
    leaveOldPlace(node);
    return insertBefore.call(this, node, at) as T;
  };
  Node.prototype.appendChild = function <T extends Node>(this: Node, node: T): T {
    leaveOldPlace(node);
    return appendChild.call(this, node) as T;
  };
}

export function TranslatedPage(): null {
  useEffect(() => {
    if (watching) return;
    watching = new MutationObserver(read);
    watching.observe(document.body, { childList: true, subtree: true });
  }, []);
  return null;
}
