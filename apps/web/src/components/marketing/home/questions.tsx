import { Faq } from "@/components/marketing/faq";

import { Section, TITLE } from "./frame";

/** `Faq` is not wrapped in a reveal: opening an answer resizes it. */
export function Questions() {
  return (
    <Section id="faq" className="grid gap-x-10 px-4 pt-12 pb-8 sm:px-8 lg:grid-cols-[1fr_2fr] lg:py-28">
      <h2 className={`${TITLE} max-w-72 self-start`}>Questions people ask us first</h2>
      <Faq />
    </Section>
  );
}
