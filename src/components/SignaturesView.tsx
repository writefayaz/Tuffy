'use client';

import { Button, CheckBox, Input, MessageStrip, Option, Select, Tag, TextArea } from '@ui5/webcomponents-react';
import { useState } from 'react';
import { cancelRequestAction, declineRequestAction, requestSignaturesAction, sendSigningCodeAction, signRequestAction } from '@/app/actions';
import { ConfirmButton, ErrorStrip, Field, useAction } from '@/components/ui';
import { formatDate, t } from '@/i18n';
import type { SignatureRequest, TargetType } from '@/server/signatures';

type Scope = { orgId: string; projectId: string };
const TYPES: TargetType[] = ['gate', 'status_report', 'change', 'document', 'cutover'];
const STATUS_DESIGN = { pending: 'Information', completed: 'Positive', declined: 'Negative', cancelled: 'Neutral', changed: 'Critical' } as const;

/** Signature requests: ask people to sign a record, and sign what is waiting for you. */
export function SignaturesView({
  scope,
  requests,
  signable,
  people,
  me,
  canRequest,
  mailReady,
}: {
  scope: Scope;
  requests: SignatureRequest[];
  signable: Record<TargetType, { id: string; label: string }[]> | null;
  people: { id: string; name: string }[];
  me: { id: string; name: string; email: string };
  canRequest: boolean;
  mailReady: boolean;
}) {
  const { run, error, pending } = useAction();
  const [form, setForm] = useState({ targetType: 'gate' as TargetType, targetId: '', signerIds: [] as string[], order: 'parallel', message: '' });
  const options = signable?.[form.targetType] ?? [];
  const targetId = options.some((o) => o.id === form.targetId) ? form.targetId : (options[0]?.id ?? '');

  return (
    <div className="stack">
      <ErrorStrip error={error} />
      {!mailReady ? (
        <MessageStrip design="Critical" hideCloseButton>
          {t('signatures.needsMail')}
        </MessageStrip>
      ) : null}

      {canRequest && signable ? (
        <details className="tile">
          <summary>
            <strong>{t('signatures.new')}</strong>
          </summary>
          <div className="stack" style={{ marginTop: '0.75rem' }}>
            <div className="form">
              <Field label={t('signatures.what')}>
                <Select value={form.targetType} onChange={(e) => setForm({ ...form, targetType: (e.detail.selectedOption.value ?? 'gate') as TargetType, targetId: '' })}>
                  {TYPES.map((k) => (
                    <Option key={k} value={k}>
                      {t(`signatures.type_${k}`)}
                    </Option>
                  ))}
                </Select>
              </Field>
              <Field label={t('signatures.record')} hint={options.length === 0 ? t(`signatures.none_${form.targetType}`) : undefined}>
                <Select value={targetId} disabled={options.length === 0} onChange={(e) => setForm({ ...form, targetId: e.detail.selectedOption.value ?? '' })}>
                  {options.map((o) => (
                    <Option key={o.id} value={o.id}>
                      {o.label}
                    </Option>
                  ))}
                </Select>
              </Field>
              <Field label={t('signatures.order')}>
                <Select value={form.order} onChange={(e) => setForm({ ...form, order: e.detail.selectedOption.value ?? 'parallel' })}>
                  <Option value="parallel">{t('signatures.order_parallel')}</Option>
                  <Option value="sequential">{t('signatures.order_sequential')}</Option>
                </Select>
              </Field>
              <Field label={t('signatures.signers')} wide hint={form.order === 'sequential' ? t('signatures.orderHint') : undefined}>
                <div className="checks">
                  {people.map((p) => (
                    <CheckBox
                      key={p.id}
                      text={p.name}
                      checked={form.signerIds.includes(p.id)}
                      onChange={(e) => setForm({ ...form, signerIds: e.target.checked ? [...form.signerIds, p.id] : form.signerIds.filter((x) => x !== p.id) })}
                    />
                  ))}
                </div>
              </Field>
              <Field label={t('signatures.message')} wide>
                <TextArea rows={2} value={form.message} onInput={(e) => setForm({ ...form, message: e.target.value })} />
              </Field>
            </div>
            <div>
              <Button
                design="Emphasized"
                disabled={pending || !targetId || form.signerIds.length === 0}
                onClick={() => run(() => requestSignaturesAction(scope, { ...form, targetId }), () => setForm({ ...form, signerIds: [], message: '' }))}
              >
                {t('signatures.request')}
              </Button>
            </div>
          </div>
        </details>
      ) : null}

      {requests.length === 0 ? <div className="tile muted">{t('signatures.empty')}</div> : null}
      {requests.map((r) => (
        <RequestCard key={r.id} scope={scope} request={r} me={me} canRequest={canRequest} />
      ))}
    </div>
  );
}

/** One line of the frozen copy. Nested values are shown as compact text. */
function show(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'object') return Array.isArray(value) ? t('signatures.items', { n: value.length }) : t('signatures.details');
  return String(value);
}

function RequestCard({ scope, request: r, me, canRequest }: { scope: Scope; request: SignatureRequest; me: { id: string; name: string; email: string }; canRequest: boolean }) {
  const { run, error, pending } = useAction();
  const [code, setCode] = useState('');
  const [name, setName] = useState(me.name);
  const [reason, setReason] = useState('');
  const [sent, setSent] = useState(false);
  const criteria = Array.isArray(r.snapshot.criteria) ? (r.snapshot.criteria as { text: string; status: string; mandatory: boolean }[]) : null;
  const rows = Object.entries(r.snapshot).filter(([k, v]) => k !== 'criteria' && k !== 'figures' && show(v) !== '');

  return (
    <article className={r.myTurn ? 'tile sign-mine stack' : 'tile stack'} style={{ gap: '0.75rem' }}>
      <ErrorStrip error={error} />
      <div className="row">
        <strong>
          {r.record_no} · {r.target_label}
        </strong>
        <Tag design={STATUS_DESIGN[r.status]}>{t(`signatures.status_${r.status}`)}</Tag>
        <span className="muted small">
          {t(`signatures.type_${r.target_type}`)} · {t('signatures.askedBy', { name: r.requested_by_name ?? '', date: formatDate(r.created_at.slice(0, 10)) })}
        </span>
        <span className="spacer" />
        {r.certificate_document_id ? <a href={`/o/${scope.orgId}/p/${scope.projectId}/documents`}>{t('signatures.openCertificate')}</a> : null}
        {canRequest && r.status === 'pending' ? (
          <ConfirmButton label={t('signatures.cancel')} confirmLabel={t('signatures.cancelConfirm')} disabled={pending} onConfirm={() => run(() => cancelRequestAction(scope, r.id))} />
        ) : null}
      </div>
      {r.message ? <p className="report-text">{r.message}</p> : null}
      {r.status === 'changed' ? (
        <MessageStrip design="Critical" hideCloseButton>
          {t('signatures.changedText')}
        </MessageStrip>
      ) : null}

      <ul className="plain">
        {r.signers.map((s) => (
          <li key={s.user_id} className="row small">
            <span>
              {r.sign_order === 'sequential' ? `${s.position}. ` : ''}
              {s.name}
            </span>
            <Tag design={s.status === 'signed' ? 'Positive' : s.status === 'declined' ? 'Negative' : 'Neutral'}>{t(`signatures.signer_${s.status}`)}</Tag>
            {s.signed_at ? <span className="muted">{t('signatures.signedAs', { name: s.signed_name ?? '', date: formatDate(s.signed_at.slice(0, 10)) })}</span> : null}
            {s.decline_reason ? <span className="muted">{s.decline_reason}</span> : null}
          </li>
        ))}
      </ul>

      <details open={r.myTurn}>
        <summary className="small">{t('signatures.whatIsSigned')}</summary>
        <dl className="proposal" style={{ marginTop: '0.5rem' }}>
          {rows.map(([key, value]) => (
            <div key={key}>
              <dt>{key.replace(/_/g, ' ')}</dt>
              <dd>{show(value)}</dd>
            </div>
          ))}
        </dl>
        {criteria ? (
          <ul className="small">
            {criteria.map((c) => (
              <li key={c.text}>
                {c.text} · {t(`status.${c.status}`)}
                {c.mandatory ? ` · ${t('gates.mandatory')}` : ''}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="small muted" style={{ wordBreak: 'break-all' }}>
          {t('signatures.fingerprint')}: {r.fingerprint}
        </p>
      </details>

      {r.myTurn ? (
        <div className="tile stack" style={{ gap: '0.5rem' }}>
          <strong>{t('signatures.yourTurn')}</strong>
          <span className="small muted">{t('signatures.howTo', { email: me.email })}</span>
          <div className="row" style={{ alignItems: 'end' }}>
            <Button disabled={pending} onClick={() => run(() => sendSigningCodeAction(scope, r.id), () => setSent(true))}>
              {sent ? t('signatures.sendAgain') : t('signatures.sendCode')}
            </Button>
            <Field label={t('signatures.code')}>
              <Input maxlength={6} value={code} onInput={(e) => setCode(e.target.value)} />
            </Field>
            <Field label={t('signatures.typedName')}>
              <Input value={name} onInput={(e) => setName(e.target.value)} />
            </Field>
            <Button design="Emphasized" disabled={pending || code.trim().length < 6 || name.trim().length < 2} onClick={() => run(() => signRequestAction(scope, r.id, { code, name }))}>
              {t('signatures.sign')}
            </Button>
          </div>
          {sent ? <span className="small muted">{t('signatures.codeSent', { email: me.email })}</span> : null}
          <div className="row" style={{ alignItems: 'end' }}>
            <Field label={t('signatures.declineReason')}>
              <Input value={reason} onInput={(e) => setReason(e.target.value)} />
            </Field>
            <Button design="Negative" disabled={pending || !reason.trim()} onClick={() => run(() => declineRequestAction(scope, r.id, reason))}>
              {t('signatures.decline')}
            </Button>
          </div>
        </div>
      ) : null}
    </article>
  );
}
