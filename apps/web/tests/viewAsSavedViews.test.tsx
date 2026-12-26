import { screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

import { useCallViews } from "@/lib/api/callViews";
import { useSavedViews } from "@/lib/api/leads";
import { useClientSession } from "@/lib/api/session";

import { OWNER_ME } from "./fixtures/sharedReads";
import { renderClientPage } from "./harness";

function Probe() {
  const session = useClientSession();
  const leads = useSavedViews(session);
  const calls = useCallViews(session);
  if (leads.isPending || calls.isPending) return <p>reading</p>;
  return <p>{leads.isError || calls.isError ? "did not load" : `${leads.data.length + calls.data.length} views`}</p>;
}

/** A saved view is one person's; refused, both lists told every operator "Some filters did not load". */
it("asks for no saved view while an operator views the account", async () => {
  window.history.replaceState(null, "", "/c/acme/leads?view=admin");
  const { calls } = await renderClientPage(<Probe />, { "/v1/me": { ...OWNER_ME, impersonating: true } });
  await waitFor(() => expect(screen.getByText("0 views")).toBeTruthy());
  expect(calls.filter((call) => call.path.endsWith("/views"))).toEqual([]);
  window.history.replaceState(null, "", "/");
});
