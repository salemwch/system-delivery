import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { BackLink, Disclosure, Facts, PageHeader, Panel, StatusBadge } from "@/components/ui";
import { orNotFound } from "@/lib/api";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { formatDateTime } from "@/lib/format";
import { toLocale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { fetchHubChoices, fetchUser } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";
import {
  changeRoles,
  disableUser,
  enableUser,
  resetPassword,
  resetSecondFactor,
  updateUser,
} from "@/lib/user-actions";
import { USERS } from "@/lib/user-copy";
import { profileInputs, reachedAt, rolesInput } from "@/lib/user-forms";

export default async function UserPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const t = translate(USERS, locale);
  const session = await requireSession(locale);
  if (!hasPermission(session, P.USER_READ)) {
    notFound();
  }
  const [user, hubs] = await Promise.all([orNotFound(fetchUser(id)), fetchHubChoices()]);
  const active = user.status !== "DISABLED";
  const isMerchant = user.merchantId !== null;
  // Their phone and their access follow the driver record (docs/05 §5).
  const onlyDrives = user.roles.every((role) => role === "DRIVER");
  const hubNames = hubs.filter((hub) => user.hubScope.includes(hub.value));

  return (
    <div className="max-w-5xl space-y-4">
      <BackLink href={`/${locale}/users`} label={t.back} />
      <PageHeader title={user.fullName}>
        <StatusBadge kind="account" status={user.status} locale={locale} />
      </PageHeader>

      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <Facts
          items={[
            { label: t.email, value: <span className="ltr-isolate">{reachedAt(user)}</span> },
            { label: t.phone, value: <span className="ltr-isolate">{user.phone ?? "—"}</span> },
            {
              label: t.roles,
              value: user.roles.map((role) => labelOf("role", role, locale)).join(" · "),
            },
            {
              label: t.hubs,
              value: isMerchant ? null : (
                <bdi>
                  {hubNames.length === 0
                    ? t.everyHub
                    : hubNames.map((hub) => hub.label).join(" · ")}
                </bdi>
              ),
            },
            {
              label: t.lastLogin,
              value:
                user.lastLoginAt === null
                  ? t.never
                  : formatDateTime(user.lastLoginAt, locale, timezone()),
            },
            { label: t.secondFactor, value: user.mfaEnabled ? t.required : t.notRequired },
          ]}
        />
        {isMerchant ? <p className="text-sm text-slate-600">{t.merchantLogin}</p> : null}
        {onlyDrives ? <p className="text-sm text-slate-600">{t.driverLogin}</p> : null}
      </div>

      {hasPermission(session, P.USER_MANAGE) && !onlyDrives ? (
        <>
          <Panel title={t.edit}>
            <ActionForm
              action={updateUser}
              locale={locale}
              submit={t.save}
              done={t.saved}
              hidden={{ userId: id, ...(isMerchant ? {} : { worksAtHubs: "1" }) }}
              inputs={profileInputs(locale, hubs, user)}
            />
          </Panel>
          {isMerchant ? null : (
            <Panel title={t.changeRoles}>
              <ActionForm
                action={changeRoles}
                locale={locale}
                submit={t.changeRoles}
                note={t.rolesNote}
                done={t.saved}
                tone="quiet"
                hidden={{ userId: id }}
                inputs={[rolesInput(locale, user)]}
              />
            </Panel>
          )}
          <Panel title={t.access}>
            <div className="space-y-3">
              {active ? (
                <>
                  <Disclosure label={t.resetPassword}>
                    <ActionForm
                      action={resetPassword}
                      locale={locale}
                      submit={t.resetPassword}
                      tone="quiet"
                      note={t.resetPasswordNote}
                      hidden={{ userId: id }}
                    />
                  </Disclosure>
                  {user.mfaEnabled ? (
                    <Disclosure label={t.resetFactor}>
                      <ActionForm
                        action={resetSecondFactor}
                        locale={locale}
                        submit={t.resetFactor}
                        tone="danger"
                        note={t.resetFactorNote}
                        done={t.saved}
                        hidden={{ userId: id }}
                      />
                    </Disclosure>
                  ) : null}
                  {id === session.userId ? null : (
                    <Disclosure label={t.disable}>
                      <ActionForm
                        action={disableUser}
                        locale={locale}
                        submit={t.disable}
                        tone="danger"
                        note={t.disableNote}
                        hidden={{ userId: id }}
                        inputs={[
                          { name: "reason", label: t.reason, required: true, maxLength: 500 },
                        ]}
                      />
                    </Disclosure>
                  )}
                </>
              ) : (
                <ActionForm
                  action={enableUser}
                  locale={locale}
                  submit={t.enable}
                  hidden={{ userId: id }}
                />
              )}
            </div>
          </Panel>
        </>
      ) : null}
    </div>
  );
}
