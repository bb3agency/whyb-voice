import { act, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useCreateAgent } from "@/lib/api/agents";
import { useCreateCampaign, useDuplicateCampaign } from "@/lib/api/campaigns";
import { useLogRightsRequest } from "@/lib/api/compliancePack";
import { useCreateFollowUp } from "@/lib/api/followUps";
import { useCreateInboundLine } from "@/lib/api/inboundLines";
import { useClientSession } from "@/lib/api/session";

import { problem, renderClientPage, type Routes } from "./harness";

/**
 * D-1186: a press after a lost answer carries the first press's key, so the server answers it from
 * the first; the press after an answer carries a new one, because it is a person asking for another.
 */

type Made = { isError: boolean; isSuccess: boolean; mutate: () => void };

const LINE = { agent_id: "a1", name: "Front desk" };
const AGENT = { name: "Reception", direction: "both", language_primary: "te-IN" } as const;
const CASES: readonly [string, string, () => Made][] = [
  [
    "a campaign draft",
    "/v1/campaigns",
    () => {
      const create = useCreateCampaign(useClientSession());
      return { ...create, mutate: () => create.mutate({ agent_id: "a1", name: "Diwali", classification: "service" } as never) };
    },
  ],
  [
    "a copy of a campaign",
    "/v1/campaigns/c1/duplicate",
    () => {
      const copy = useDuplicateCampaign(useClientSession(), "c1");
      return { ...copy, mutate: () => copy.mutate({ with_unreached: false } as never) };
    },
  ],
  [
    "an inbound line",
    "/v1/inbound-lines",
    () => {
      const create = useCreateInboundLine(useClientSession());
      return { ...create, mutate: () => create.mutate(LINE) };
    },
  ],
  [
    "a data request",
    "/v1/compliance/rights-requests",
    () => {
      const log = useLogRightsRequest(useClientSession());
      return { ...log, mutate: () => log.mutate({ kind: "access", channel: "email", phone: "+910000000000" } as never) };
    },
  ],
  [
    "an agent",
    "/v1/agents",
    () => {
      const create = useCreateAgent(useClientSession());
      return { ...create, mutate: () => create.mutate(AGENT) };
    },
  ],
  [
    "a Follow-up",
    "/v1/follow-ups",
    () => {
      const create = useCreateFollowUp(useClientSession());
      return { ...create, mutate: () => create.mutate({ name: "Call back", trigger: { kind: "manual" }, steps: [] } as never) };
    },
  ],
];

describe("one key per attempt", () => {
  it.each(CASES)("%s keeps its key until it is answered", async (_what, path, useMade) => {
    let made!: Made;
    function Probe() {
      made = useMade();
      return null;
    }
    const routes: Routes = { [`POST ${path}`]: problem(503, { title: "No answer" }) };
    const { calls } = await renderClientPage(<Probe />, routes);
    const keys = () => calls.filter((call) => call.method === "POST" && call.path === path).map((call) => call.headers["Idempotency-Key"]);
    const press = async (settled: () => boolean, count: number) => {
      act(() => made.mutate());
      await waitFor(() => expect(keys()).toHaveLength(count));
      await waitFor(() => expect(settled()).toBe(true));
    };

    await press(() => made.isError, 1);
    (routes as Record<string, unknown>)[`POST ${path}`] = { id: "new", status: "draft", contacts_added: 0 };
    await press(() => made.isSuccess, 2);
    await press(() => made.isSuccess, 3);

    const [lost, again, another] = keys();
    expect(lost).toBeTruthy();
    expect(again).toBe(lost);
    expect(another).not.toBe(lost);
  });

  it("gives an agent asked for under another name another key", async () => {
    let create!: ReturnType<typeof useCreateAgent>;
    function Probe() {
      create = useCreateAgent(useClientSession());
      return null;
    }
    const { calls } = await renderClientPage(<Probe />, { "POST /v1/agents": problem(503, { title: "No answer" }) });
    for (const name of ["Reception", "Front desk", "Reception"]) {
      await act(async () => void (await create.mutateAsync({ ...AGENT, name }).catch(() => {})));
    }
    const [first, renamed, again] = calls.filter((call) => call.method === "POST").map((call) => call.headers["Idempotency-Key"]);
    expect(first).toBeTruthy();
    expect(renamed).not.toBe(first);
    expect(again).toBe(first);
  });
});
