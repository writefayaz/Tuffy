'use client';

import { Button, Label, MessageStrip, Option, Select } from '@ui5/webcomponents-react';
import { setViewAsAction } from '@/app/actions';
import { useAction } from '@/components/ui';
import { t } from '@/i18n';

/** Admins only: preview the app with another role's permissions. The server enforces the preview. */
export function ViewAsBar({ orgId, roles, viewingAs }: { orgId: string; roles: string[]; viewingAs: string | null }) {
  const { run, pending } = useAction();
  const change = (role: string | null) => run(() => setViewAsAction(orgId, role));

  if (viewingAs) {
    return (
      <div className="banner">
        <MessageStrip design="Critical" hideCloseButton>
          <span className="row">
            {t('viewAs.banner', { role: t(`role.${viewingAs}`) })}
            <Button design="Transparent" disabled={pending} onClick={() => change(null)}>
              {t('viewAs.stop')}
            </Button>
          </span>
        </MessageStrip>
      </div>
    );
  }
  return (
    <div className="banner row" style={{ justifyContent: 'flex-end' }}>
      <Label>{t('viewAs.label')}</Label>
      <Select
        accessibleName={t('viewAs.label')}
        style={{ width: '14rem' }}
        disabled={pending}
        value="admin"
        onChange={(e) => change(e.detail.selectedOption.value ?? null)}
      >
        {roles.map((r) => (
          <Option key={r} value={r}>
            {t(`role.${r}`)}
          </Option>
        ))}
      </Select>
    </div>
  );
}
