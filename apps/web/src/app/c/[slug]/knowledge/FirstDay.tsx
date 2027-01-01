"use client";

import { Camera, Globe, Mic, Pencil } from "lucide-react";

import { CardName, LightBand, LightTile } from "@/components/console/lightCards";
import { SECONDARY_BUTTON } from "@/components/ui";

import { AddFile, AddLink } from "./AddDocument";
import { CARD_END } from "./cards";
import { MAX_UPLOAD_MB } from "./uploadCopy";

/** The ways to teach, and "speak": the first of them with the microphone asked for at once. */
export type TeachWay = "say" | "speak" | "offer" | "question" | "file" | "link";

/** The three ways in on the day nothing has been given yet, each ready to use where it stands. */
export function FirstWays({ onTeach }: { onTeach: (way: TeachWay) => void }) {
  return (
    <section aria-labelledby="first-day">
      <h2 id="first-day" className="text-title text-ink">
        Tell it once, and every agent can answer callers
      </h2>
      <p className="mb-4 mt-1 text-body text-ink-muted">Nothing is here yet. Start any way you like.</p>
      <LightBand light="garden" className="lg:grid-cols-3">
        <LightTile>
          <CardName icon={Globe} place="sea">
            Give your website
          </CardName>
          <p className="mt-3 text-body text-ink-muted">We read its main pages for you.</p>
          <div className={`${CARD_END} *:w-full`}>
            <AddLink allowed reason={null} first />
          </div>
        </LightTile>
        <LightTile>
          <CardName icon={Camera} place="sunrise">
            Send a photo or a file
          </CardName>
          <p className="mt-3 text-body text-ink-muted">A price list, a menu or a brochure. Up to {MAX_UPLOAD_MB} MB.</p>
          <div className={`${CARD_END} *:w-full`}>
            <AddFile allowed first />
          </div>
        </LightTile>
        <LightTile>
          <CardName icon={Mic} place="evening">
            Say it, or type it
          </CardName>
          <p className="mt-3 text-body text-ink-muted">In your own words, in any language.</p>
          <div className={`${CARD_END} gap-2!`}>
            <button type="button" className={SECONDARY_BUTTON} onClick={() => onTeach("speak")}>
              <Mic aria-hidden className="h-4 w-4" />
              Say it
            </button>
            <button type="button" className={SECONDARY_BUTTON} onClick={() => onTeach("say")}>
              <Pencil aria-hidden className="h-4 w-4" />
              Type it
            </button>
          </div>
        </LightTile>
      </LightBand>
    </section>
  );
}
