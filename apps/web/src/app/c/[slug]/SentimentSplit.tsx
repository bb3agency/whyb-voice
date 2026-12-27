"use client";

import { Smile } from "lucide-react";

import { DonutChart } from "@/components/arc/donut-chart";
import { formatCount } from "@/components/ui";

import { lookup } from "@/lib/lookup";
import { sentimentWord } from "@/lib/callReview";
import { say } from "@/lib/words/say";

import { FoldSection } from "./campaigns/FoldSection";

const TITLE = () => say("How callers sounded");

/**
 * Each mood in the colour of what it means, whichever is largest this week: green for
 * pleased (the brand's own good news), grey for neutral, red for upset. By rank, the
 * series palette would paint "Negative" green in a week when most callers were unhappy.
 * Grey is the faint ink, not the chart's pale slate, which is 1.5:1 on white.
 */
const MOOD_COLOR: Record<string, string> = {
  positive: "var(--series-1)",
  neutral: "var(--text-faint)",
  negative: "var(--chart-danger)",
};

/**
 * HOW CALLERS SOUNDED in the last 7 days: the counts the server scored, as parts of the
 * calls it scored. Nothing guessed: with nothing scored the chart says so. A row until opened,
 * which says the share that sounded pleased and, when there were any, the share that did not.
 */
export function SentimentSplit({ split }: { split: Record<string, number> }) {
  const rows = Object.entries(split)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((sum, [, count]) => sum + count, 0);
  const share = (mood: string) => {
    const count = rows.find(([key]) => key === mood)?.[1] ?? 0;
    // As the ring's own list rounds it, so the row and the chart under it never disagree.
    const percent = Math.round((count / total) * 100);
    return count === 0 ? null : `${percent < 1 ? "<1" : percent}% ${sentimentWord(mood).toLowerCase()}`;
  };
  const said = [share("positive"), share("negative")].filter((part) => part !== null).join(", ");
  return (
    <FoldSection
      id="how-callers-sounded"
      title={TITLE()}
      tone="details"
      icon={Smile}
      value={total === 0 ? say("None rated yet") : said || share("neutral")}
    >
      <DonutChart
        title={TITLE()}
        hideTitle
        description={say("Calls we rated in the last 7 days")}
        labelColumn={say("Caller mood")}
        segments={rows.map(([mood, count]) => ({ label: sentimentWord(mood), value: count, color: lookup(MOOD_COLOR, mood) }))}
        centerValue={formatCount(total)}
        centerLabel={total === 1 ? say("call rated") : say("calls rated")}
        size={140}
        empty={say("No calls rated in the last 7 days.")}
      />
    </FoldSection>
  );
}
