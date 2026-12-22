import { FIELD, FIELD_LABEL, formatPhone } from "@/components/ui";
import type { Forwarding } from "@/lib/api/forwarding";

/** Which WHYB Voice number an existing number forwards to. Asked only when there is a choice. */
export function ForwardsToField({
  id,
  numbers,
  value,
  onChange,
  disabled = false,
}: {
  id: string;
  numbers: Forwarding["whyb_numbers"];
  value: string | null;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  return (
    <div>
      <label htmlFor={id} className={FIELD_LABEL}>
        Forwards to
      </label>
      <select
        id={id}
        className={`${FIELD} sm:max-w-80`}
        value={value ?? ""}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {numbers.map((number) => (
          <option key={number.id} value={number.id}>
            {formatPhone(number.e164)}
          </option>
        ))}
      </select>
    </div>
  );
}
