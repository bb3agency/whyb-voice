import { CallTypes } from "./callTypes";
import { Head, Section } from "./frame";

export function Capabilities() {
  return (
    <Section id="capabilities">
      <Head title="One agent for every kind of call">
        Give it one job or all five. Each has its own script, in your words.
      </Head>
      <CallTypes />
    </Section>
  );
}
