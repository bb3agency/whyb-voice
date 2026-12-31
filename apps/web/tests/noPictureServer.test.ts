/** Next's picture server is off, and nothing here asks for it. */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import nextConfig from "../next.config";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../src");

it("answers no request to fetch and draw a picture", () => {
  // `NextNodeServer` answers `/_next/image` with a 404 when this is set (next 15.5.31).
  expect(nextConfig.images).toEqual({ unoptimized: true });
});

it("is asked for by no screen", () => {
  const asking = readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name))
    .filter((name) => /from "next\/(?:legacy\/)?image"/.test(readFileSync(join(SRC, name), "utf8")));
  expect(asking).toEqual([]);
});
