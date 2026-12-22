/** The version people see rises with every release, without anybody typing it. */
import { beforeEach, describe, expect, it, vi } from "vitest";

import packageJson from "../package.json";

const git = vi.hoisted(() => ({ shallow: "false", commits: "7025", missing: false }));

vi.mock("node:child_process", async (original) => {
  const execSync = (command: string) => {
    if (git.missing) throw new Error("git: not found");
    if (command.includes("is-shallow-repository")) return Buffer.from(`${git.shallow}\n`);
    if (command.includes("rev-list --count")) return Buffer.from(`${git.commits}\n`);
    return Buffer.from("aaaaaaaaa\n");
  };
  return { ...(await original<object>()), execSync, default: { execSync } };
});

async function shown(): Promise<string | undefined> {
  vi.resetModules();
  return (await import("../next.config")).default.env?.NEXT_PUBLIC_APP_VERSION;
}

describe("the version a build shows", () => {
  beforeEach(() => Object.assign(git, { shallow: "false", commits: "7025", missing: false }));

  it("counts the changes in the build, so the next release is always higher", async () => {
    const [major, minor] = packageJson.version.split(".");
    expect(await shown()).toBe(`${major}.${minor}.7025`);
    git.commits = "7031";
    expect(await shown()).toBe(`${major}.${minor}.7031`);
  });

  it("shows package.json's version where the changes cannot be counted", async () => {
    git.shallow = "true";
    expect(await shown()).toBe(packageJson.version);
    git.missing = true;
    expect(await shown()).toBe(packageJson.version);
  });
});
