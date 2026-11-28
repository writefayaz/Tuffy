'use client';

import { Bar, Button, Dialog, IllustratedMessage, Input, Title } from '@ui5/webcomponents-react';
import '@ui5/webcomponents-fiori/dist/illustrations/NoData.js';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { createOrgAction } from '@/app/actions';
import { ErrorStrip, Field, useAction } from '@/components/ui';
import { t } from '@/i18n';

interface OrgRow {
  id: string;
  name: string;
  shortCode: string;
  role: string;
  projects: number;
}

export function OrgsView({ orgs }: { orgs: OrgRow[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [shortCode, setShortCode] = useState('');
  const { run, error, setError, pending } = useAction();

  function create() {
    run(
      () => createOrgAction({ name, shortCode }),
      (id) => router.push(`/o/${id}`),
    );
  }

  return (
    <div className="frame-main">
      <div className="page">
        <div className="page-head">
          <div>
            <Title level="H1" size="H3">
              {t('orgs.title')}
            </Title>
            <p>{t('orgs.intro')}</p>
          </div>
          <Button design="Emphasized" onClick={() => setOpen(true)}>
            {t('orgs.new')}
          </Button>
        </div>

        {orgs.length === 0 ? (
          <IllustratedMessage name="NoData" titleText={t('orgs.empty')} subtitleText={t('orgs.emptyText')} />
        ) : (
          <div className="grid">
            {orgs.map((o) => (
              <Link key={o.id} href={`/o/${o.id}`} className="tile">
                <h3>{o.shortCode}</h3>
                <div className="figure" style={{ fontSize: '1.25rem' }}>
                  {o.name}
                </div>
                <p className="muted small">
                  {t('orgs.projects', { n: o.projects })} · {t('orgs.yourRole')}:{' '}
                  {o.role === 'owner' ? t('orgs.owner') : t(`role.${o.role}`)}
                </p>
              </Link>
            ))}
          </div>
        )}
      </div>

      <Dialog
        open={open}
        headerText={t('orgs.new')}
        onClose={() => setOpen(false)}
        footer={
          <Bar
            design="Footer"
            endContent={
              <>
                <Button design="Emphasized" disabled={pending} onClick={create}>
                  {t('app.save')}
                </Button>
                <Button
                  design="Transparent"
                  onClick={() => {
                    setError(null);
                    setOpen(false);
                  }}
                >
                  {t('app.cancel')}
                </Button>
              </>
            }
          />
        }
      >
        <div className="stack" style={{ minWidth: 'min(24rem, 80vw)' }}>
          <ErrorStrip error={error} />
          <Field label={t('orgs.name')} required>
            <Input value={name} onInput={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t('orgs.shortCode')} hint={t('orgs.shortCodeHint')}>
            <Input value={shortCode} maxlength={6} onInput={(e) => setShortCode(e.target.value.toUpperCase())} />
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
