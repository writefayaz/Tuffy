'use client';

import {
  Bar,
  Button,
  Dialog,
  Input,
  MessageStrip,
  Option,
  Select,
  Switch,
  Table,
  TableCell,
  TableHeaderCell,
  TableHeaderRow,
  TableRow,
  Tag,
  Text,
  TextArea,
  Title,
} from '@ui5/webcomponents-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useState } from 'react';
import { addMemberAction, changeMemberRoleAction, removeMemberAction, updateOrgAction } from '@/app/actions';
import { ErrorStrip, Field, useAction } from '@/components/ui';
import { t } from '@/i18n';
import type { Template } from '@/server/templates';
import { TemplateEditor, TemplateList, type TemplateRow } from './TemplatesView';

interface Props {
  orgId: string;
  section: 'team' | 'roles' | 'audit' | 'templates' | 'settings';
  templates: TemplateRow[];
  template: Template | null;
  org: {
    name: string;
    short_code: string;
    industry: string | null;
    country: string | null;
    primary_contact: string | null;
    contact_email: string | null;
    notes: string | null;
    reporting_currency: string;
    ai_enabled: boolean;
  };
  canTeam: boolean;
  canSettings: boolean;
  members: { user_id: string; name: string; email: string; role_key: string; is_owner: boolean }[];
  matrix: { roles: { key: string }[]; permissions: { key: string; group_key: string }[]; grants: string[] };
  audit: {
    id: string;
    at: string;
    user_name: string | null;
    action: string;
    entity_type: string;
    entity_label: string | null;
    project_name: string | null;
  }[];
  auditFilter: { action: string; type: string };
  auditLimit: number;
}

const AUDIT_ACTIONS = ['created', 'updated', 'deleted', 'seeded', 'invited', 'revoked'];
const AUDIT_TYPES = ['organisation', 'member', 'project', 'project_member', 'phase', 'task', 'milestone', 'quality_gate', 'gate_criterion', 'module', 'template'];

export function AdminView(props: Props) {
  const base = `/o/${props.orgId}/admin`;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <Title level="H1" size="H3">
            {t('admin.title')}
          </Title>
          <p>{props.org.name}</p>
        </div>
      </div>
      <nav className="tabs">
        {(['team', 'roles', 'audit', 'templates', 'settings'] as const).map((s) => (
          <Link key={s} href={`${base}?section=${s}`} aria-current={s === props.section ? 'page' : undefined}>
            {t(`admin.${s}`)}
          </Link>
        ))}
      </nav>
      {props.section === 'team' ? <Team {...props} /> : null}
      {props.section === 'roles' ? <Matrix {...props} /> : null}
      {props.section === 'audit' ? <Audit {...props} /> : null}
      {props.section === 'templates' ? (
        props.template ? (
          // A key per template, so the editor starts afresh when another one is opened.
          <TemplateEditor key={props.template.projectType} orgId={props.orgId} template={props.template} canEdit={props.canSettings} />
        ) : (
          <TemplateList orgId={props.orgId} list={props.templates} canEdit={props.canSettings} />
        )
      ) : null}
      {props.section === 'settings' ? <Settings {...props} /> : null}
    </div>
  );
}

function Team({ orgId, members, matrix, canTeam }: Props) {
  const { run, error, setError, pending } = useAction();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', role: 'viewer', password: '' });
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  return (
    <div className="stack">
      {open ? null : <ErrorStrip error={error} />}
      <Table
        overflowMode="Popin"
        headerRow={
          <TableHeaderRow>
            <TableHeaderCell minWidth="12rem">{t('settings.person')}</TableHeaderCell>
            <TableHeaderCell minWidth="14rem">{t('admin.role')}</TableHeaderCell>
            <TableHeaderCell minWidth="8rem">{''}</TableHeaderCell>
          </TableHeaderRow>
        }
      >
        {members.map((m) => (
          <TableRow key={m.user_id} rowKey={m.user_id}>
            <TableCell>
              <div>
                {m.name}
                <div className="muted small">{m.email}</div>
              </div>
            </TableCell>
            <TableCell>
              {m.is_owner ? (
                <Tag design="Information">{t('orgs.owner')}</Tag>
              ) : canTeam ? (
                <Select
                  accessibleName={t('admin.role')}
                  value={m.role_key}
                  disabled={pending}
                  onChange={(e) => run(() => changeMemberRoleAction(orgId, m.user_id, e.detail.selectedOption.value ?? m.role_key))}
                >
                  {matrix.roles.map((r) => (
                    <Option key={r.key} value={r.key}>
                      {t(`role.${r.key}`)}
                    </Option>
                  ))}
                </Select>
              ) : (
                t(`role.${m.role_key}`)
              )}
            </TableCell>
            <TableCell>
              {canTeam && !m.is_owner ? (
                <Button design="Transparent" disabled={pending} onClick={() => run(() => removeMemberAction(orgId, m.user_id))}>
                  {t('app.remove')}
                </Button>
              ) : null}
            </TableCell>
          </TableRow>
        ))}
      </Table>
      {canTeam ? (
        <div>
          <Button design="Emphasized" onClick={() => setOpen(true)}>
            {t('admin.addMember')}
          </Button>
        </div>
      ) : null}

      <Dialog
        open={open}
        headerText={t('admin.addMember')}
        onClose={() => setOpen(false)}
        footer={
          <Bar
            design="Footer"
            endContent={
              <>
                <Button
                  design="Emphasized"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => addMemberAction(orgId, form),
                      () => {
                        setOpen(false);
                        setForm({ name: '', email: '', role: 'viewer', password: '' });
                      },
                    )
                  }
                >
                  {t('app.add')}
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
        <div className="stack" style={{ width: 'min(26rem, 80vw)' }}>
          <ErrorStrip error={error} />
          <Text className="muted small">{t('admin.addMemberText')}</Text>
          <Field label={t('orgs.name')} required>
            <Input value={form.name} onInput={(e) => set('name')(e.target.value)} />
          </Field>
          <Field label={t('auth.email')} required>
            <Input type="Email" value={form.email} onInput={(e) => set('email')(e.target.value)} />
          </Field>
          <Field label={t('admin.role')} required>
            <Select value={form.role} onChange={(e) => set('role')(e.detail.selectedOption.value ?? 'viewer')}>
              {matrix.roles.map((r) => (
                <Option key={r.key} value={r.key}>
                  {t(`role.${r.key}`)}
                </Option>
              ))}
            </Select>
          </Field>
          <Field label={t('admin.initialPassword')} hint={`${t('admin.initialPasswordHint')} ${t('auth.passwordHint', { n: 10 })}`}>
            <Input type="Password" value={form.password} onInput={(e) => set('password')(e.target.value)} />
          </Field>
        </div>
      </Dialog>
    </div>
  );
}

function Matrix({ matrix }: Props) {
  const granted = new Set(matrix.grants);
  const groups = [...new Set(matrix.permissions.map((p) => p.group_key))];
  return (
    <div className="stack">
      <Text className="muted">{t('admin.matrixText')}</Text>
      <div className="matrix-wrap">
        <table className="matrix">
          <thead>
            <tr>
              <th>{t('admin.permission')}</th>
              {matrix.roles.map((r) => (
                <th key={r.key}>
                  <span>{t(`role.${r.key}`)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <Fragment key={group}>
                <tr className="group">
                  <td colSpan={matrix.roles.length + 1}>{t(`permissionGroup.${group}`)}</td>
                </tr>
                {matrix.permissions
                  .filter((p) => p.group_key === group)
                  .map((p) => (
                    <tr key={p.key}>
                      <td>{t(`permission.${p.key}`)}</td>
                      {matrix.roles.map((r) => {
                        const yes = granted.has(`${r.key}:${p.key}`);
                        return (
                          <td key={r.key} aria-label={yes ? t('app.yes') : t('app.no')}>
                            {yes ? '✓' : ''}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Audit({ orgId, audit, auditFilter, auditLimit }: Props) {
  const router = useRouter();
  const go = (next: { action: string; type: string }) => {
    const q = new URLSearchParams({ section: 'audit' });
    if (next.action) q.set('action', next.action);
    if (next.type) q.set('type', next.type);
    router.push(`/o/${orgId}/admin?${q}`);
  };
  return (
    <div className="stack">
      <Text className="muted">{t('admin.auditText', { n: auditLimit })}</Text>
      <div className="row">
        <Select
          accessibleName={t('admin.action')}
          value={auditFilter.action}
          onChange={(e) => go({ ...auditFilter, action: e.detail.selectedOption.value ?? '' })}
        >
          <Option value="">
            {t('admin.action')}: {t('app.all')}
          </Option>
          {AUDIT_ACTIONS.map((a) => (
            <Option key={a} value={a}>
              {t(`audit.${a}`)}
            </Option>
          ))}
        </Select>
        <Select
          accessibleName={t('admin.type')}
          value={auditFilter.type}
          onChange={(e) => go({ ...auditFilter, type: e.detail.selectedOption.value ?? '' })}
        >
          <Option value="">
            {t('admin.type')}: {t('app.all')}
          </Option>
          {AUDIT_TYPES.map((a) => (
            <Option key={a} value={a}>
              {a}
            </Option>
          ))}
        </Select>
      </div>
      <Table
        overflowMode="Popin"
        headerRow={
          <TableHeaderRow>
            <TableHeaderCell minWidth="9rem">{t('admin.when')}</TableHeaderCell>
            <TableHeaderCell minWidth="9rem">{t('admin.who')}</TableHeaderCell>
            <TableHeaderCell minWidth="6rem">{t('admin.action')}</TableHeaderCell>
            <TableHeaderCell minWidth="8rem">{t('admin.type')}</TableHeaderCell>
            <TableHeaderCell minWidth="16rem" width="35%">
              {t('admin.entity')}
            </TableHeaderCell>
            <TableHeaderCell minWidth="10rem">{t('admin.project')}</TableHeaderCell>
          </TableHeaderRow>
        }
      >
        {audit.map((a) => (
          <TableRow key={a.id} rowKey={a.id}>
            <TableCell>{a.at}</TableCell>
            <TableCell>{a.user_name ?? ''}</TableCell>
            <TableCell>{t(`audit.${a.action}`)}</TableCell>
            <TableCell>{a.entity_type}</TableCell>
            <TableCell>{a.entity_label ?? ''}</TableCell>
            <TableCell>{a.project_name ?? ''}</TableCell>
          </TableRow>
        ))}
      </Table>
    </div>
  );
}

function Settings({ orgId, org, canSettings }: Props) {
  const { run, error, pending } = useAction();
  const [saved, setSaved] = useState(false);
  const [form, setForm] = useState({
    name: org.name,
    industry: org.industry ?? '',
    country: org.country ?? '',
    primaryContact: org.primary_contact ?? '',
    contactEmail: org.contact_email ?? '',
    notes: org.notes ?? '',
    reportingCurrency: org.reporting_currency,
    aiEnabled: org.ai_enabled,
  });
  const set = (key: keyof typeof form) => (value: string) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: value }));
  };
  const ro = !canSettings;
  return (
    <div className="page-narrow">
      <ErrorStrip error={error} />
      {saved ? (
        <MessageStrip design="Positive" style={{ marginBottom: '1rem' }} onClose={() => setSaved(false)}>
          {t('app.saved')}
        </MessageStrip>
      ) : null}
      <div className="form">
        <Field label={t('orgs.name')} required>
          <Input readonly={ro} value={form.name} onInput={(e) => set('name')(e.target.value)} />
        </Field>
        <Field label={t('orgs.shortCode')}>
          <Input readonly value={org.short_code} />
        </Field>
        <Field label={t('orgs.industry')}>
          <Input readonly={ro} value={form.industry} onInput={(e) => set('industry')(e.target.value)} />
        </Field>
        <Field label={t('orgs.country')}>
          <Input readonly={ro} value={form.country} onInput={(e) => set('country')(e.target.value)} />
        </Field>
        <Field label={t('orgs.primaryContact')}>
          <Input readonly={ro} value={form.primaryContact} onInput={(e) => set('primaryContact')(e.target.value)} />
        </Field>
        <Field label={t('orgs.contactEmail')}>
          <Input readonly={ro} type="Email" value={form.contactEmail} onInput={(e) => set('contactEmail')(e.target.value)} />
        </Field>
        <Field label={t('orgs.reportingCurrency')}>
          <Input readonly={ro} maxlength={3} value={form.reportingCurrency} onInput={(e) => set('reportingCurrency')(e.target.value.toUpperCase())} />
        </Field>
        <Field label={t('admin.ai')} hint={t('admin.aiText')}>
          <div>
            <Switch
              accessibleName={t('admin.ai')}
              disabled={ro}
              checked={form.aiEnabled}
              onChange={(e) => {
                setSaved(false);
                setForm((f) => ({ ...f, aiEnabled: e.target.checked }));
              }}
            />
          </div>
        </Field>
        <Field label={t('orgs.notes')} wide>
          <TextArea readonly={ro} rows={3} value={form.notes} onInput={(e) => set('notes')(e.target.value)} />
        </Field>
      </div>
      {canSettings ? (
        <div className="form-actions">
          <Button design="Emphasized" disabled={pending} onClick={() => run(() => updateOrgAction(orgId, form), () => setSaved(true))}>
            {t('app.save')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
