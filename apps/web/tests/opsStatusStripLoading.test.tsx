import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { OpsStatusStrip } from "@/app/admin/ops/OpsStatusStrip";

function strip(status: "loading" | "unreadable") {
  render(
    <OpsStatusStrip
      platform={undefined}
      deadLetters={{ status }}
      engineDrift={{ status }}
      onJump={() => undefined}
    />,
  );
}

describe("the ops status strip before it has an answer", () => {
  it("shows that it is loading, not a fact", () => {
    strip("loading");
    expect(screen.queryByText("Unknown")).toBeNull();
    expect(screen.getAllByText("Loading")).toHaveLength(5);
  });

  it("says Unknown once the read has failed", () => {
    strip("unreadable");
    expect(screen.getAllByText("Unknown")).toHaveLength(5);
    expect(screen.queryByText("Loading")).toBeNull();
  });
});
