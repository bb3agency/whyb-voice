import { CallTypes } from "./callTypes";
import { Head, Section } from "./frame";

export function Capabilities() {
  return (
    <Section id="capabilities">
      <Head title="Takes calls. Makes calls.">Start with one job. Add more any time.</Head>
      <CallTypes />
    </Section>
  );
}
