import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { Skeleton } from "@/components/ui";

/**
 * Every operator screen without its own, while it opens: the shell already prints the page's
 * name, so this holds the line under it and one panel, the shape the page is about to have.
 */
export default function AdminScreenLoading() {
  return (
    <PageStack>
      <PageTop summaryPending />
      <Panel>
        <Skeleton rows={6} label="Opening this screen" />
      </Panel>
    </PageStack>
  );
}
