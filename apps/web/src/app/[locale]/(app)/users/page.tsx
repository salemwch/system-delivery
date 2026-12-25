import Link from "next/link";
import { notFound } from "next/navigation";

import {
  DataTable,
  EmptyState,
  FilterSelect,
  LINK_BUTTON_CLASS,
  NextPage,
  PageHeader,
  StatusBadge,
} from "@/components/ui";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { filled } from "@/lib/form-data";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { fetchUsers } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";
import { USERS } from "@/lib/user-copy";
import { STAFF_ROLES, reachedAt } from "@/lib/user-forms";

/** Everybody who can sign in, whatever they sign in to. */
export default async function UsersPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cursor?: string; role?: string; status?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(USERS, locale);
  const messages = MESSAGES[locale];
  const session = await requireSession(locale);
  if (!hasPermission(session, P.USER_READ)) {
    notFound();
  }
  const query = await searchParams;
  const filters = { ...filled("role", query.role), ...filled("status", query.status) };
  const users = await fetchUsers(query.cursor, filters);
  const base = `/${locale}/users`;

  return (
    <div className="space-y-4">
      <PageHeader title={messages.users}>
        {hasPermission(session, P.USER_MANAGE) ? (
          <Link href={`${base}/new`} className={LINK_BUTTON_CLASS}>
            {t.add}
          </Link>
        ) : null}
      </PageHeader>

      <form className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <FilterSelect
          name="role"
          label={t.roles}
          all={t.allRoles}
          value={query.role}
          options={[...STAFF_ROLES, "DRIVER", "MERCHANT"].map((role) => ({
            value: role,
            label: labelOf("role", role, locale),
          }))}
        />
        <FilterSelect
          name="status"
          label={messages.status}
          all={t.allStatuses}
          value={query.status}
          options={["ACTIVE", "DISABLED"].map((status) => ({
            value: status,
            label: labelOf("account", status, locale),
          }))}
        />
        <button type="submit" className={LINK_BUTTON_CLASS}>
          {t.show}
        </button>
      </form>

      {users.data.length === 0 ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : (
        <DataTable headers={[t.name, t.email, t.roles, messages.status, t.lastLogin]}>
          {users.data.map((user) => (
            <tr key={user.id} className="hover:bg-slate-50">
              <td className="px-4 py-3 text-sm font-medium">
                <Link href={`${base}/${user.id}`} className="text-brand hover:underline">
                  <bdi>{user.fullName}</bdi>
                </Link>
              </td>
              <td className="px-4 py-3 text-sm">
                <span className="ltr-isolate">{reachedAt(user)}</span>
              </td>
              <td className="px-4 py-3 text-sm">
                {user.roles.map((role) => labelOf("role", role, locale)).join(" · ")}
              </td>
              <td className="px-4 py-3">
                <StatusBadge kind="account" status={user.status} locale={locale} />
              </td>
              <td className="px-4 py-3 text-sm text-slate-600">
                {user.lastLoginAt === null
                  ? t.never
                  : formatDateTime(user.lastLoginAt, locale, timezone())}
              </td>
            </tr>
          ))}
        </DataTable>
      )}

      <NextPage cursor={users.cursor} base={base} query={filters} locale={locale} />
    </div>
  );
}
