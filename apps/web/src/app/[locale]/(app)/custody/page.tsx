import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import {
  DataTable,
  EmptyState,
  INPUT_CLASS,
  LINK_BUTTON_CLASS,
  NextPage,
  PageHeader,
  StatusBadge,
} from "@/components/ui";
import { ApiError } from "@/lib/api";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { CUSTODY } from "@/lib/custody-copy";
import { fetchManifests, findManifestByCode } from "@/lib/custody-queries";
import { filled } from "@/lib/form-data";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { labelOf, optionsOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";

/** What is moving between hubs, newest first. */
export default async function CustodyPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cursor?: string; status?: string; type?: string; code?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(CUSTODY, locale);
  const messages = MESSAGES[locale];
  const tz = timezone();
  const session = await requireSession(locale);
  if (!hasPermission(session, P.MANIFEST_READ)) {
    notFound();
  }
  const query = await searchParams;
  const base = `/${locale}/custody`;

  const code = (query.code ?? "").trim().toUpperCase();
  if (code !== "") {
    const found = await idOf(code);
    if (found !== null) {
      redirect(`${base}/${found}`);
    }
  }

  const filters = { ...filled("status", query.status), ...filled("type", query.type) };
  const manifests = await fetchManifests(query.cursor, filters);

  return (
    <div className="space-y-4">
      <PageHeader title={messages.custody}>
        <div className="flex flex-wrap gap-2">
          {hasPermission(session, P.MANIFEST_RECEIVE) ? (
            <Link href={`${base}/arrivals`} className={LINK_BUTTON_CLASS}>
              {t.arrivals}
            </Link>
          ) : null}
          {hasPermission(session, P.MANIFEST_SEAL) ? (
            <Link href={`${base}/new`} className={LINK_BUTTON_CLASS}>
              {t.create}
            </Link>
          ) : null}
        </div>
      </PageHeader>

      <div className="grid gap-3 lg:grid-cols-2">
        <form className="flex items-end gap-3">
          <input
            name="code"
            defaultValue={query.code}
            placeholder={t.scanManifest}
            aria-label={t.scanManifest}
            autoComplete="off"
            className={INPUT_CLASS}
          />
          <button type="submit" className={LINK_BUTTON_CLASS}>
            {t.open}
          </button>
        </form>
        <form className="grid grid-cols-[1fr_1fr_auto] items-end gap-3">
          <Choice name="type" kind="manifestType" all={t.allTypes} value={query.type} />
          <Choice name="status" kind="manifest" all={t.allStatuses} value={query.status} />
          <button type="submit" className={LINK_BUTTON_CLASS}>
            {t.show}
          </button>
        </form>
      </div>
      {code === "" ? null : (
        <p role="alert" className="text-sm font-medium text-red-700">
          {t.unknownCode}
        </p>
      )}

      {manifests.data.length === 0 ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : (
        <DataTable
          headers={[
            t.code,
            messages.status,
            t.type,
            t.from,
            t.to,
            t.parcels,
            t.differences,
            t.openedAt,
          ]}
        >
          {manifests.data.map((manifest) => (
            <tr key={manifest.id} className="hover:bg-slate-50">
              <td className="px-4 py-3">
                <Link
                  href={`${base}/${manifest.id}`}
                  className="ltr-isolate font-mono text-sm text-brand hover:underline"
                >
                  {manifest.code}
                </Link>
              </td>
              <td className="px-4 py-3">
                <StatusBadge kind="manifest" status={manifest.status} locale={locale} />
              </td>
              <td className="px-4 py-3 text-sm">
                {labelOf("manifestType", manifest.type, locale)}
              </td>
              <td className="px-4 py-3 text-sm">
                <bdi>{manifest.fromHubName ?? manifest.fromDriverName ?? "—"}</bdi>
              </td>
              <td className="px-4 py-3 text-sm">
                <bdi>{manifest.toHubName ?? manifest.toDriverName ?? "—"}</bdi>
              </td>
              <td className="px-4 py-3 text-sm tabular-nums">{manifest.itemCount}</td>
              <td
                className={
                  manifest.discrepancyCount === 0
                    ? "px-4 py-3 text-sm tabular-nums"
                    : "px-4 py-3 text-sm font-semibold tabular-nums text-red-700"
                }
              >
                {manifest.discrepancyCount}
              </td>
              <td className="px-4 py-3 text-sm text-slate-600">
                {formatDateTime(manifest.createdAt, locale, tz)}
              </td>
            </tr>
          ))}
        </DataTable>
      )}

      <NextPage cursor={manifests.cursor} base={base} query={filters} locale={locale} />
    </div>
  );

  function Choice(input: {
    name: string;
    kind: "manifest" | "manifestType";
    all: string;
    value: string | undefined;
  }) {
    return (
      <select
        name={input.name}
        defaultValue={input.value ?? ""}
        aria-label={input.all}
        className={INPUT_CLASS}
      >
        <option value="">{input.all}</option>
        {optionsOf(input.kind, locale).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }
}

async function idOf(code: string): Promise<string | null> {
  try {
    return (await findManifestByCode(code)).id;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null;
    }
    throw error;
  }
}
