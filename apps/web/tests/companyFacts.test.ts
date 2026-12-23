import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { SUPPLIER_NAME, SUPPORT_EMAIL } from "@/lib/companyFacts";
import { resolvePlaceholders } from "@/lib/legal/placeholders";

import { relPosix } from "./repoPaths";

const SRC = join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "src");

it("prints the same address and name as the legal pages", () => {
  expect(SUPPORT_EMAIL).toBe(resolvePlaceholders("{{SUPPORT_EMAIL}}"));
  expect(SUPPLIER_NAME).toBe(resolvePlaceholders("{{LEGAL_ENTITY_NAME}}"));
});

/** The register carries our own notes beside each value; these files are read on the server only. */
const MAY_READ_THE_REGISTER = [/^lib\/legal\//, /^app\/legal\//, /^lib\/seo\/structuredData\.ts$/];

it("keeps the legal register and its notes out of the browser's scripts", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.tsx?$/.test(path))
    .map((path) => join(SRC, path));
  expect(files.length).toBeGreaterThan(500);
  const readers = files
    .filter((path) => /from\s+["'](?:@\/lib\/legal|\.{1,2}(?:\/[\w.-]+)*)\/placeholders["']/.test(readFileSync(path, "utf8")))
    .map((path) => relPosix(SRC, path));
  expect(readers.length).toBeGreaterThan(0);
  expect(readers.filter((path) => !MAY_READ_THE_REGISTER.some((one) => one.test(path)))).toEqual([]);
  expect(readers.filter((path) => readFileSync(join(SRC, path), "utf8").includes('"use client"'))).toEqual([]);
});
