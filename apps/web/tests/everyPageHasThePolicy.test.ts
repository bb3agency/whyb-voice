/** Every page is sent with the Content-Security-Policy, whatever its address ends in. */
import { unstable_doesMiddlewareMatch as reaches } from "next/experimental/testing/server";
import { expect, it } from "vitest";

import nextConfig from "../next.config";
import { config } from "../src/middleware";

const covered = (url: string) => reaches({ config, nextConfig, url });

it.each(["/", "/c/shop", "/c/shop/leads/x.png", "/admin/clients/x.svg", "/auth/sign-in", "/no-such-page.webp"])(
  "covers the page %s",
  (url) => expect(covered(url)).toBe(true),
);

it.each(["/_next/static/chunks/1-ab.js", "/brand/icon.png", "/icons/icon-192.png", "/favicon.ico"])(
  "leaves the file %s alone",
  (url) => expect(covered(url)).toBe(false),
);
