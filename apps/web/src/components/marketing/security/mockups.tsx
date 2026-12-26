import { Panel, Tag } from "@/components/marketing/home/mockups/kit";

/**
 * The control `/security` talks about, drawn as the console draws it. Labels are the console's
 * own and the people are made up (see `home/mockups/kit.tsx` for the rules).
 *
 * Every sentence a mockup prints is either a console label or a line the page already
 * states. A mockup is not allowed to say something about a control the page does not.
 */

/**
 * The team screen (`settings/team`): "People", each with a role, and the two roles in the
 * console's own words (`lib/api/members.ts` `ROLE_COPY`).
 */
export function RolesMock() {
  const people = [
    { name: "Lakshmi Reddy", role: "Owner", you: true },
    { name: "Ravi Teja", role: "Staff", you: false },
    { name: "Divya Naidu", role: "Staff", you: false },
  ] as const;
  const roles = [
    {
      label: "Owner",
      can: "Everything: billing, campaigns, team, exports.",
    },
    {
      label: "Staff",
      can: "Leads and calls, with phone numbers. No billing, campaigns, team or exports.",
    },
  ] as const;
  return (
    <Panel className="flex flex-col overflow-hidden">
      <span className="border-b border-line bg-app/70 px-4 py-2.5 text-[13px] font-semibold text-ink">
        People
      </span>
      {people.map(({ name, role, you }, i) => (
        <span
          key={name}
          className={`mk-rise mk-s${i + 1} flex items-center gap-2.5 border-b border-line px-4 py-2.5 text-[13px]`}
        >
          <span className="min-w-0 break-words font-emphasis text-ink">{name}</span>
          {you && <span className="text-[13px] text-ink-muted">(you)</span>}
          <span className="ml-auto">
            <Tag tone={role === "Owner" ? "brand" : "slate"}>{role}</Tag>
          </span>
        </span>
      ))}
      <span className="flex flex-col gap-2 bg-app/50 px-4 py-3">
        {roles.map(({ label, can }) => (
          <span key={label} className="flex flex-col gap-0.5 text-[13px] leading-snug">
            <span className="font-semibold text-ink">{label}</span>
            <span className="text-ink-muted">{can}</span>
          </span>
        ))}
      </span>
    </Panel>
  );
}
