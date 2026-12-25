import { timezone } from "./config";
import { translate } from "./copy";
import type { Locale } from "./i18n";
import { optionsOf } from "./labels";
import { NETWORK } from "./network-copy";
import type { HubSummary } from "./queries";
import type { FormInput } from "@/components/action-form";

/** What can still change once a hub exists. */
export function hubInputs(
  locale: Locale,
  hubs: readonly HubSummary[],
  hub?: HubSummary,
): readonly FormInput[] {
  const t = translate(NETWORK, locale);
  return [
    { name: "name", label: t.name, required: true, maxLength: 200, defaultValue: hub?.name },
    {
      name: "type",
      label: t.type,
      kind: "select",
      required: true,
      options: optionsOf("hubType", locale),
      defaultValue: hub?.type,
    },
    {
      name: "parentHubId",
      label: t.parent,
      kind: "select",
      emptyLabel: t.noParent,
      options: hubs
        .filter((other) => other.status === "ACTIVE" && other.id !== hub?.id)
        .map((other) => ({ value: other.id, label: other.name })),
      defaultValue: hub?.parentHubId ?? undefined,
    },
    {
      name: "timezone",
      label: t.timezone,
      kind: "select",
      required: true,
      options: Intl.supportedValuesOf("timeZone").map((zone) => ({ value: zone, label: zone })),
      defaultValue: hub?.timezone ?? timezone(),
    },
  ];
}
