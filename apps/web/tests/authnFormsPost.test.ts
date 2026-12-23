import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const AUTHN = "src/components/authn";
const FILES = [
  ...readdirSync(AUTHN).filter((name) => name.endsWith(".tsx")).map((name) => join(AUTHN, name)),
  "src/app/signup/page.tsx",
];

describe("forms that take a password, a code or an address", () => {
  // Sent before the page's script is there, a form without a method goes out as a GET, with
  // everything typed in the page's address.
  it("are never sent as a GET", () => {
    const forms = FILES.flatMap((file) =>
      Array.from(readFileSync(file, "utf8").matchAll(/<form\b[^>]*?(?=on[A-Z]|noValidate|>)[^>]*/g), (form) => ({
        file,
        post: form[0].includes('method="post"'),
      })),
    );
    expect(forms.length).toBeGreaterThanOrEqual(10);
    expect(forms.filter((form) => !form.post)).toEqual([]);
  });
});
