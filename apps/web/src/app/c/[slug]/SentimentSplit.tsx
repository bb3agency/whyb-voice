"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { Smile } from "lucide-react";

import { DonutChart } from "@/components/arc/donut-chart";
import { formatCount, shareText } from "@/components/ui";
import type { CallResults } from "@/lib/api/analytics";
import { lookup } from "@/lib/lookup";
import { sentimentWord } from "@/lib/callReview";
import { say } from "@/lib/words/say";

import { ResultsRow } from "./ResultsRow";

const TITLE = () => say("How callers sounded");

/**
 * Each mood in the colour of what it means, whichever is largest: green for
 * pleased (the brand's own good news), grey for neutral, red for upset. By rank, the
 * series palette would paint "Negative" green whenever most callers were unhappy.
 * Grey is the faint ink, not the chart's pale slate, which is 1.5:1 on white.
 */
const MOOD_COLOR: Record<string, string> = {
  positive: "var(--series-1)",
  neutral: "var(--text-faint)",
  negative: "var(--chart-danger)",
};

/**
 * HOW CALLERS SOUNDED on the dates chosen: the counts the server scored, as parts of the
 * calls it scored. Nothing guessed: with nothing scored the chart says so. A row until opened,
 * which says the share that sounded pleased and, when there were any, the share that did not.
 */
export function SentimentSplit({ results, dates }: { results: UseQueryResult<CallResults>; dates: string }) {
  return (
    <ResultsRow
      id="how-callers-sounded"
      title={TITLE()}
      tone="details"
      icon={Smile}
      results={results}
      row={({ calls, sentiment_split }) => {
        const rows = Object.entries(sentiment_split)
          .filter(([, count]) => count > 0)
          .sort((a, b) => b[1] - a[1]);
        const total = rows.reduce((sum, [, count]) => sum + count, 0);
        const share = (mood: string) => {
          const count = rows.find(([key]) => key === mood)?.[1] ?? 0;
          // As the ring's own list says it, so the row and the chart under it never disagree.
          return count === 0 ? null : `${shareText(count, total)} ${sentimentWord(mood).toLowerCase()}`;
        };
        const said = [share("positive"), share("negative")].filter((part) => part !== null).join(", ");
        const none = calls === 0 ? say("No calls on these dates") : say("None rated yet");
        return {
          value: total === 0 ? none : said || share("neutral"),
          inside: (
            <DonutChart
              title={TITLE()}
              hideTitle
              description={dates}
              labelColumn={say("Caller mood")}
              segments={rows.map(([mood, count]) => ({ label: sentimentWord(mood), value: count, color: lookup(MOOD_COLOR, mood) }))}
              centerValue={formatCount(total)}
              centerLabel={total === 1 ? say("call rated") : say("calls rated")}
              size={140}
              empty={none}
            />
          ),
        };
      }}
    />
  );
}
