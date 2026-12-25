import { translate } from "./copy";
import type { Locale } from "./i18n";
import { labelOf, optionsOf } from "./labels";
import type { Choice, UserSummary } from "./queries";
import { USERS } from "./user-copy";
import type { FormInput } from "@/components/action-form";

/** The roles a person in the office or a hub can be given, the least powerful last. */
export const STAFF_ROLES = [
  "OWNER",
  "DISPATCHER",
  "HUB_OPERATOR",
  "FINANCE",
  "COMMERCIAL",
] as const;

/** A driver's login has no address of its own: they sign in with their phone (docs/05 §5). */
export function reachedAt(user: UserSummary): string {
  return user.email.endsWith(".invalid") ? "—" : user.email;
}

/** DRIVER is offered only to somebody who has it: a new driver starts from the fleet. */
export function rolesInput(locale: Locale, user?: UserSummary): FormInput {
  const offered =
    user?.roles.includes("DRIVER") === true ? [...STAFF_ROLES, "DRIVER"] : STAFF_ROLES;
  return {
    name: "roles",
    label: translate(USERS, locale).roles,
    kind: "checkboxes",
    options: offered.map((role) => ({ value: role, label: labelOf("role", role, locale) })),
    defaultValue: user?.roles.join(","),
  };
}

export function profileInputs(
  locale: Locale,
  hubs: readonly Choice[],
  user?: UserSummary,
): readonly FormInput[] {
  const t = translate(USERS, locale);
  return [
    {
      name: "fullName",
      label: t.name,
      required: true,
      maxLength: 200,
      defaultValue: user?.fullName,
    },
    { name: "phone", label: t.phone, kind: "tel", defaultValue: user?.phone ?? undefined },
    {
      name: "locale",
      label: t.language,
      kind: "select",
      options: optionsOf("language", locale),
      defaultValue: user?.locale ?? locale,
    },
    // A merchant's login belongs to a merchant, never to a hub.
    ...(user !== undefined && user.merchantId !== null
      ? []
      : ([
          {
            name: "hubScope",
            label: t.hubs,
            kind: "checkboxes",
            hint: t.hubsHint,
            options: hubs,
            defaultValue: user?.hubScope.join(","),
          },
        ] as const)),
  ];
}
