// @vitest-environment jsdom
/**
 * React error #418 on a page that arrives in pieces: a child of an element lands
 * just after React asked for it, and React must take the element up again at its own place in the page.
 * Runs the React that Next puts in our pages, in both its builds; it passes only with
 * `patches/next@*.patch` or with a Next that carries React's fix.
 */
import { createRequire } from "node:module";

import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

type Client = {
  hydrateRoot: (at: Element, tree: ReactNode, options: { onRecoverableError: (error: unknown) => void }) => { unmount: () => void };
};
type ReactModule = typeof import("react");

const load = createRequire(import.meta.url);
const settle = () => new Promise((done) => setTimeout(done, 50));

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllEnvs();
});

describe.each(["production", "development"])("the page's React, %s build", (build) => {
  it("keeps the server's elements when a child arrives late", async () => {
    vi.stubEnv("NODE_ENV", build);
    // Either slash: on Windows a forward slash alone clears nothing, and the second build runs on the first one's React.
    for (const path of Object.keys(load.cache)) if (/[\\/]next[\\/]dist[\\/]compiled[\\/]/.test(path)) delete load.cache[path];
    const React = load("next/dist/compiled/react") as ReactModule;
    const client = load(`next/dist/compiled/react-dom/cjs/react-dom-client.${build}.js`) as Client;

    document.body.innerHTML = '<div id="page"><main><section>One</section><section>Two</section></main></div>';
    const page = document.querySelector("#page")!;
    const main = page.querySelector("main");
    const sections = [...page.querySelectorAll("section")];

    // A child that is there one turn after React first asks for it, as a row of the page's data
    // is when it lands at that moment. One that takes longer makes React start over, which is right.
    const late = Promise.resolve(React.createElement("section", { key: "2" }, "Two"));
    const failures: unknown[] = [];
    let root: ReturnType<Client["hydrateRoot"]> | undefined;
    // As Next starts a page.
    React.startTransition(() => {
      root = client.hydrateRoot(
        page,
        React.createElement("main", null, React.createElement("section", { key: "1" }, "One"), late),
        { onRecoverableError: (error) => failures.push(error) },
      );
    });
    await settle();

    expect(failures).toEqual([]);
    expect(page.querySelector("main")).toBe(main);
    expect([...page.querySelectorAll("section")]).toEqual(sections);
    expect(page.textContent).toBe("OneTwo");
    root?.unmount();
  });
});
