import { useQuery } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Providers } from "@/app/providers";
import { ApiProblem } from "@/lib/api/client";

vi.mock("@/components/UpdateWatcher", () => ({ UpdateWatcher: () => null }));

const refusal = new ApiProblem(500, { detail: "Not now.", kind: "internal", retryable: false });

describe("a page that waits for a read its own parts also use", () => {
  it("asks once when the read fails, and shows the page", async () => {
    const asked = vi.fn(() => Promise.reject(refusal));
    const useRoster = () => useQuery({ queryKey: ["roster"], queryFn: asked });
    const Part = () => <p>{useRoster().error ? "Your agents did not load." : "waiting"}</p>;
    const Page = () => (useRoster().isLoading ? <p>Opening</p> : <Part />);
    render(
      <Providers>
        <Page />
      </Providers>,
    );
    expect(await screen.findByText("Your agents did not load.")).toBeTruthy();
    await act(async () => {
      await new Promise((later) => setTimeout(later, 100));
    });
    expect(screen.getByText("Your agents did not load.")).toBeTruthy();
    expect(asked).toHaveBeenCalledTimes(1);
  });
});
