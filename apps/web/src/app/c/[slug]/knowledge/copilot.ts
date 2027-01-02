"use client";

import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";

/*
 * THE TEACH BOX, DECLARED TO THE SCREEN ASSISTANT.
 *
 * One field: what the owner wants the agents to know. Pip can draft it ("write our
 * delivery areas from the profile"), and teaching it is Pip's own action
 * (`knowledge_teach`, D-821): the facts and rules come back to this box for the owner to
 * keep before anything is saved. There is no agent field: facts are the business's and
 * every agent answers from them (D-689); rules pick their agent in the review. A caller's
 * question is answered in the Questions to answer list instead (D-893).
 *
 * On another screen (an agent's What it knows) the box sits inside a `CopilotSurfaceScope`,
 * which supplies that screen's route and title and merges this field with the rest of it.
 */
export function useKnowledgeCopilot({
  body,
  given,
  setBody,
}: {
  body: string;
  /** These words were just given to Pip to teach. The box is then no field of its own: asked to
   *  teach them, Pip wrote them back into it and the owner went round in a circle. */
  given: boolean;
  setBody: (value: string) => void;
}) {
  useCopilotSurface({
    route: "/c/{slug}/knowledge",
    title: "Knowledge",
    realm: "client",
    facts: given ? [{ key: "teaching", label: "The words in the box were given to you to teach", value: "yes" }] : [],
    fields: given ? [] : [
      {
        id: "kb-teach",
        label: "What should your agents know?",
        type: "textarea",
        value: body,
        help: "Plain words, in any language the agents speak. It is sorted into facts every agent gets and rules for one agent, and the owner checks each before it is saved.",
      },
    ],
    apply: (items) => {
      for (const item of items) {
        if (item.field_id === "kb-teach") setBody(asText(item.value));
      }
    },
  });
}
