"use client";

import type { RefObject } from "react";

import { SearchField } from "@/components/arc/search-field";
import { isImeComposing } from "@/lib/imeEnter";
import { say } from "@/lib/words/say";
import { useOwnWords } from "@/lib/api/ownWords";

/**
 * THE TWO WAYS TO FIND SOMEBODY, behind the search button over the list: by name or last digits, and by
 * what they asked for.
 */
export function LeadsSearch({
  search,
  onSearch,
  ask,
  onAsk,
  onAskSubmit,
  box,
}: {
  search: string;
  onSearch: (value: string) => void;
  ask: string;
  onAsk: (value: string) => void;
  onAskSubmit: () => void;
  /** The first box, for the keyboard to land in when the search opens. */
  box: RefObject<HTMLInputElement | null>;
}) {
  const own = useOwnWords();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="w-full min-w-0 sm:w-56">
        {/* The lens debounces what reaches the API (`useLeadsLens`), so every keystroke
              goes to it. The API caps `search` at 60 characters and 422s beyond it. */}
        <SearchField
          ref={box}
          label={say("Search {people}", { people: own.people })}
          hideLabel
          value={search}
          onValueChange={onSearch}
          maxLength={60}
          placeholder={say("Name or last digits")}
          slashToFocus
          deferred
        />
      </div>
      {/* THE QUESTION BOX (D-504). It fires when the person says so, on Enter, never while
          they type: each submission buys one embedding against this account's AI ceiling.
          Clearing the box clears the question, because `askTerm` is what the lens reads. */}
      <form
        className="w-full sm:w-auto sm:min-w-0 sm:flex-1 lg:max-w-md"
        /* See `SavedViewBar`: the browser never refuses a form on a client screen,
           including the ones with no rule for it to refuse on. */
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          onAskSubmit();
        }}
      >
        <SearchField
          label={say("Find {people} by what they asked for", { people: own.people })}
          hideLabel
          value={ask}
          onValueChange={onAsk}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || isImeComposing(e)) return;
            e.preventDefault();
            onAskSubmit();
          }}
          maxLength={2000}
          clearLabel={say("Clear the question")}
          placeholder={say("What did they ask for?")}
        />
      </form>
    </div>
  );
}
