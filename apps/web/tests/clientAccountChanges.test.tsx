import { QueryClient } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { WrongAccountRedirect } from "@/app/c/[slug]/WrongAccountRedirect";
import type { Me } from "@/lib/api/client";
import { useAttention } from "@/lib/api/attention";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";

import { problem, renderClientPage } from "./harness";

/**
 * Who is here can change under an open page: another person signs in to another business in a second
 * tab (one cookie for both), or is taken off the team. What was read of the account must not stay.
 */

const ME: Me = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["leads:read", "leads:write"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
};

function Page() {
  const session = useClientSession();
  const queue = useAttention(session);
  const write = useWriteAccess(session, "leads:write", "save this");
  return (
    <>
      <WrongAccountRedirect slug="acme" />
      <p>{queue.data ? `${queue.data.total} waiting` : "nothing read"}</p>
      <button disabled={!write.allowed}>Save</button>
      <p>{write.reason}</p>
      <p>{useMe(session).data?.organization?.name}</p>
    </>
  );
}

const NOT_YOURS = problem(403, { type: "https://whybvoice.com/problems/forbidden", kind: "forbidden" });
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

describe("an account this person no longer belongs to", () => {
  it("asks who is here after one refused read, and takes away what it had read", async () => {
    const table: Record<string, unknown> = { "/v1/me": ME, "/v1/attention": { items: [], counts: {}, total: 7 } };
    const client = newClient();
    const { calls } = await renderClientPage(<Page />, table, "acme", client);
    expect(await screen.findByText("7 waiting")).toBeTruthy();

    table["/v1/attention"] = NOT_YOURS;
    table["/v1/me"] = NOT_YOURS;
    await act(async () => {
      await client.refetchQueries({ queryKey: ["attention"] });
    });

    await waitFor(() => expect(screen.getByText("nothing read")).toBeTruthy());
    expect(screen.queryByText("Sri Clinic")).toBeNull();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    // Asked again once, not after every refusal.
    const asked = calls.filter((call) => call.path === "/v1/me").length;
    await act(async () => {
      await client.refetchQueries({ queryKey: ["attention"] });
    });
    expect(calls.filter((call) => call.path === "/v1/me").length).toBe(asked);
  });

  it("keeps the page when one read is refused and the person still belongs", async () => {
    const table: Record<string, unknown> = { "/v1/me": ME, "/v1/attention": { items: [], counts: {}, total: 7 } };
    const client = newClient();
    await renderClientPage(<Page />, table, "acme", client);
    expect(await screen.findByText("7 waiting")).toBeTruthy();
    table["/v1/attention"] = NOT_YOURS;
    await act(async () => {
      await client.refetchQueries({ queryKey: ["attention"] });
    });
    expect(screen.getByText("7 waiting")).toBeTruthy();
  });
});

describe("a re-read of who is here that gets no answer", () => {
  it("leaves the controls open: the role was read, and the server still decides", async () => {
    const table: Record<string, unknown> = { "/v1/me": ME, "/v1/attention": { items: [], counts: {}, total: 0 } };
    const client = newClient();
    await renderClientPage(<Page />, table, "acme", client);
    await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false));
    table["/v1/me"] = problem(503);
    await act(async () => {
      await client.refetchQueries({ queryKey: ["me"] });
    });
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/We could not check/)).toBeNull();
  });
});
