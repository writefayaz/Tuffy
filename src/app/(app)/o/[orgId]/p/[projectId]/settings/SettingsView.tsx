'use client';

import {
  Bar,
  Button,
  CheckBox,
  DatePicker,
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
} from '@ui5/webcomponents-react';
import Link from 'next/link';
import { useState } from 'react';
import {
  addPhaseAction,
  movePhaseAction,
  removePhaseAction,
  removeProjectMemberAction,
  renamePhaseAction,
  setCurrentPhaseAction,
  setModuleAction,
  setProjectMemberAction,
  updateProjectAction,
} from '@/app/actions';
import { ErrorStrip, Field, useAction } from '@/components/ui';
import { t } from '@/i18n';

type Scope = { orgId: string; projectId: string };

interface Props {
  scope: Scope;
  section: 'profile' | 'phases' | 'modules' | 'team';
  canEdit: boolean;
  canBudget: boolean;
  seesBudget: boolean;
  project: {
    name: string;
    code: string;
    description: string | null;
    project_type: string;
    start_date: string;
    end_date: string;
    status: string;
    scope_status: string | null;
    health_override: string | null;
    budget: string | null;
    currency: string;
    contingency: string | null;
    forecast_at_completion: string | null;
  };
  phases: { id: string; name: string; current: boolean }[];
  modules: { key: string; area: string; enabled: boolean; can_disable: boolean }[];
  members: { user_id: string; name: string; email: string; roles: string[] }[];
  candidates: { id: string; name: string }[];
  roles: string[];
}

const STATUSES = ['planning', 'in_progress', 'on_hold', 'completed', 'cancelled', 'closed'];

export function SettingsView(props: Props) {
  const base = `/o/${props.scope.orgId}/p/${props.scope.projectId}/settings`;
  return (
    <div>
      <nav className="tabs">
        {(['profile', 'phases', 'modules', 'team'] as const).map((s) => (
          <Link key={s} href={`${base}?section=${s}`} aria-current={s === props.section ? 'page' : undefined}>
            {t(`settings.${s}`)}
          </Link>
        ))}
      </nav>
      {!props.canEdit ? (
        <MessageStrip design="Information" hideCloseButton style={{ marginBottom: '1rem' }}>
          {t('settings.readOnly')}
        </MessageStrip>
      ) : null}
      {props.section === 'profile' ? <Profile {...props} /> : null}
      {props.section === 'phases' ? <Phases {...props} /> : null}
      {props.section === 'modules' ? <Modules {...props} /> : null}
      {props.section === 'team' ? <Team {...props} /> : null}
    </div>
  );
}

function Profile({ scope, project, canEdit, canBudget, seesBudget }: Props) {
  const { run, error, pending } = useAction();
  const [saved, setSaved] = useState(false);
  const [form, setForm] = useState({
    name: project.name,
    description: project.description ?? '',
    startDate: project.start_date,
    endDate: project.end_date,
    status: project.status,
    scopeStatus: project.scope_status ?? '',
    healthOverride: project.health_override ?? 'green',
    budget: project.budget ?? '',
    currency: project.currency,
    contingency: project.contingency ?? '',
    forecastAtCompletion: project.forecast_at_completion ?? '',
  });
  const set = (key: keyof typeof form) => (value: string) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: value }));
  };
  const ro = !canEdit;

  return (
    <div className="page-narrow">
      <ErrorStrip error={error} />
      {saved ? (
        <MessageStrip design="Positive" style={{ marginBottom: '1rem' }} onClose={() => setSaved(false)}>
          {t('app.saved')}
        </MessageStrip>
      ) : null}
      <div className="form">
        <Field label={t('wizard.name')} required>
          <Input readonly={ro} value={form.name} onInput={(e) => set('name')(e.target.value)} />
        </Field>
        <Field label={t('wizard.code')}>
          <Input readonly value={project.code} />
        </Field>
        <Field label={t('wizard.description')} wide>
          <TextArea readonly={ro} rows={3} value={form.description} onInput={(e) => set('description')(e.target.value)} />
        </Field>
        <Field label={t('wizard.platform')}>
          <Input readonly value={`${t('wizard.platformValue')} · ${t('wizard.methodValue')}`} />
        </Field>
        <Field label={t('settings.type')}>
          <Input readonly value={t(`projectType.${project.project_type}`)} />
        </Field>
        <Field label={t('wizard.start')} required>
          <DatePicker readonly={ro} formatPattern="yyyy-MM-dd" value={form.startDate} onChange={(e) => set('startDate')(e.detail.value)} />
        </Field>
        <Field label={t('wizard.end')} required>
          <DatePicker readonly={ro} formatPattern="yyyy-MM-dd" value={form.endDate} onChange={(e) => set('endDate')(e.detail.value)} />
        </Field>
        <Field label={t('wizard.status')}>
          <Select disabled={ro} value={form.status} onChange={(e) => set('status')(e.detail.selectedOption.value ?? form.status)}>
            {STATUSES.map((s) => (
              <Option key={s} value={s}>
                {t(`status.${s}`)}
              </Option>
            ))}
          </Select>
        </Field>
        <Field label={t('wizard.scopeStatus')}>
          <Select disabled={ro} value={form.scopeStatus} onChange={(e) => set('scopeStatus')(e.detail.selectedOption.value ?? '')}>
            <Option value="">{t('app.none')}</Option>
            {['baselined', 'changed', 'under_review'].map((s) => (
              <Option key={s} value={s}>
                {t(`scopeStatus.${s}`)}
              </Option>
            ))}
          </Select>
        </Field>
        <Field label={t('wizard.health')} hint={t('wizard.healthHint')}>
          <Select disabled={ro} value={form.healthOverride} onChange={(e) => set('healthOverride')(e.detail.selectedOption.value ?? 'green')}>
            {['green', 'amber', 'red'].map((s) => (
              <Option key={s} value={s}>
                {t(`health.${s}`)}
              </Option>
            ))}
          </Select>
        </Field>
        {seesBudget ? (
          <>
            <Field label={t('wizard.budget')}>
              <Input readonly={!canBudget} type="Number" value={form.budget} onInput={(e) => set('budget')(e.target.value)} />
            </Field>
            <Field label={t('wizard.currency')}>
              <Input readonly={!canBudget} maxlength={3} value={form.currency} onInput={(e) => set('currency')(e.target.value.toUpperCase())} />
            </Field>
            <Field label={t('wizard.contingency')}>
              <Input readonly={!canBudget} type="Number" value={form.contingency} onInput={(e) => set('contingency')(e.target.value)} />
            </Field>
            <Field label={t('wizard.forecast')}>
              <Input
                readonly={!canBudget}
                type="Number"
                value={form.forecastAtCompletion}
                onInput={(e) => set('forecastAtCompletion')(e.target.value)}
              />
            </Field>
          </>
        ) : null}
      </div>
      {canEdit ? (
        <div className="form-actions">
          <Button
            design="Emphasized"
            disabled={pending}
            onClick={() =>
              run(
                () => updateProjectAction(scope, { ...form, scopeStatus: form.scopeStatus || undefined }),
                () => setSaved(true),
              )
            }
          >
            {t('app.save')}
          </Button>
        </div>
      ) : null}
      {canEdit && seesBudget ? (
        <div className="tile section">
          <h3>{t('settings.export')}</h3>
          <p className="small muted">{t('settings.exportHint')}</p>
          <a href={`/api/orgs/${scope.orgId}/projects/${scope.projectId}/export`}>{t('settings.exportLink')}</a>
        </div>
      ) : null}
    </div>
  );
}

function Phases({ scope, phases, canEdit }: Props) {
  const { run, error, pending } = useAction();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);

  return (
    <div className="page-narrow stack">
      <ErrorStrip error={error} />
      <Table
        headerRow={
          <TableHeaderRow>
            <TableHeaderCell width="45%">{t('settings.phaseName')}</TableHeaderCell>
            <TableHeaderCell>{''}</TableHeaderCell>
          </TableHeaderRow>
        }
      >
        {phases.map((p, i) => (
          <TableRow key={p.id} rowKey={p.id}>
            <TableCell>
              {editing?.id === p.id ? (
                <Input value={editing.name} onInput={(e) => setEditing({ id: p.id, name: e.target.value })} />
              ) : (
                <span className="row">
                  {p.name}
                  {p.current ? <Tag design="Information">{t('summary.current')}</Tag> : null}
                </span>
              )}
            </TableCell>
            <TableCell>
              {canEdit ? (
                <span className="row">
                  {editing?.id === p.id ? (
                    <>
                      <Button
                        design="Emphasized"
                        disabled={pending}
                        onClick={() => run(() => renamePhaseAction(scope, p.id, editing.name), () => setEditing(null))}
                      >
                        {t('app.save')}
                      </Button>
                      <Button design="Transparent" onClick={() => setEditing(null)}>
                        {t('app.cancel')}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button design="Transparent" onClick={() => setEditing({ id: p.id, name: p.name })}>
                        {t('settings.rename')}
                      </Button>
                      <Button
                        design="Transparent"
                        icon="navigation-up-arrow"
                        tooltip={t('settings.moveUp')}
                        accessibleName={t('settings.moveUp')}
                        disabled={pending || i === 0}
                        onClick={() => run(() => movePhaseAction(scope, p.id, 'up'))}
                      />
                      <Button
                        design="Transparent"
                        icon="navigation-down-arrow"
                        tooltip={t('settings.moveDown')}
                        accessibleName={t('settings.moveDown')}
                        disabled={pending || i === phases.length - 1}
                        onClick={() => run(() => movePhaseAction(scope, p.id, 'down'))}
                      />
                      {!p.current ? (
                        <Button design="Transparent" disabled={pending} onClick={() => run(() => setCurrentPhaseAction(scope, p.id))}>
                          {t('settings.makeCurrent')}
                        </Button>
                      ) : null}
                      <Button design="Transparent" disabled={pending} onClick={() => run(() => removePhaseAction(scope, p.id))}>
                        {t('app.remove')}
                      </Button>
                    </>
                  )}
                </span>
              ) : null}
            </TableCell>
          </TableRow>
        ))}
      </Table>
      {canEdit ? (
        <div className="row">
          <Input placeholder={t('settings.phaseName')} value={name} onInput={(e) => setName(e.target.value)} />
          <Button disabled={pending} onClick={() => run(() => addPhaseAction(scope, name), () => setName(''))}>
            {t('settings.addPhase')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Modules({ scope, modules, canEdit }: Props) {
  const { run, error, pending } = useAction();
  const areas = [...new Set(modules.map((m) => m.area))];
  return (
    <div className="stack">
      <ErrorStrip error={error} />
      <Text className="muted">{t('settings.modulesText')}</Text>
      <div className="grid grid-tiles">
        {areas.map((area) => (
          <div key={area} className="tile">
            <h3>{t(`area.${area}`)}</h3>
            <div className="stack" style={{ gap: '0.25rem' }}>
              {modules
                .filter((m) => m.area === area)
                .map((m) => (
                  <div key={m.key} className="row" style={{ justifyContent: 'space-between' }}>
                    <span>{t(`module.${m.key}`)}</span>
                    {m.can_disable ? (
                      <Switch
                        accessibleName={t(`module.${m.key}`)}
                        checked={m.enabled}
                        disabled={!canEdit || pending}
                        onChange={(e) => run(() => setModuleAction(scope, m.key, e.target.checked))}
                      />
                    ) : (
                      <span className="muted small">{t('settings.alwaysOn')}</span>
                    )}
                  </div>
                ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Team({ scope, members, candidates, roles, canEdit }: Props) {
  const { run, error, setError, pending } = useAction();
  const [dialog, setDialog] = useState<{ userId: string; name: string | null; roles: string[] } | null>(null);

  return (
    <div className="stack">
      {dialog ? null : <ErrorStrip error={error} />}
      <Text className="muted">{t('settings.teamText')}</Text>
      <Table
        overflowMode="Popin"
        headerRow={
          <TableHeaderRow>
            <TableHeaderCell minWidth="12rem">{t('settings.person')}</TableHeaderCell>
            <TableHeaderCell minWidth="14rem">{t('settings.roles')}</TableHeaderCell>
            <TableHeaderCell minWidth="12rem">{''}</TableHeaderCell>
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
              <span className="row">
                {m.roles.map((r) => (
                  <Tag key={r} design="Set2" colorScheme="6">
                    {t(`role.${r}`)}
                  </Tag>
                ))}
              </span>
            </TableCell>
            <TableCell>
              {canEdit ? (
                <span className="row">
                  <Button design="Transparent" onClick={() => setDialog({ userId: m.user_id, name: m.name, roles: m.roles })}>
                    {t('settings.editRoles')}
                  </Button>
                  <Button design="Transparent" disabled={pending} onClick={() => run(() => removeProjectMemberAction(scope, m.user_id))}>
                    {t('app.remove')}
                  </Button>
                </span>
              ) : null}
            </TableCell>
          </TableRow>
        ))}
      </Table>
      {canEdit ? (
        <div>
          <Button
            disabled={candidates.length === 0}
            onClick={() => setDialog({ userId: candidates[0].id, name: null, roles: ['viewer'] })}
          >
            {t('settings.addPerson')}
          </Button>
          {candidates.length === 0 ? <span className="muted small"> {t('settings.noCandidates')}</span> : null}
        </div>
      ) : null}

      <Dialog
        open={dialog !== null}
        headerText={dialog?.name ?? t('settings.addPerson')}
        onClose={() => setDialog(null)}
        footer={
          <Bar
            design="Footer"
            endContent={
              <>
                <Button
                  design="Emphasized"
                  disabled={pending}
                  onClick={() => dialog && run(() => setProjectMemberAction(scope, dialog.userId, dialog.roles), () => setDialog(null))}
                >
                  {t('app.save')}
                </Button>
                <Button
                  design="Transparent"
                  onClick={() => {
                    setError(null);
                    setDialog(null);
                  }}
                >
                  {t('app.cancel')}
                </Button>
              </>
            }
          />
        }
      >
        {dialog ? (
          <div className="stack" style={{ minWidth: 'min(24rem, 80vw)' }}>
            <ErrorStrip error={error} />
            {dialog.name === null ? (
              <Field label={t('settings.person')} required>
                <Select
                  value={dialog.userId}
                  onChange={(e) => setDialog({ ...dialog, userId: e.detail.selectedOption.value ?? dialog.userId })}
                >
                  {candidates.map((c) => (
                    <Option key={c.id} value={c.id}>
                      {c.name}
                    </Option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <Field label={t('settings.roles')} required>
              <div className="checks">
                {roles.map((r) => (
                  <CheckBox
                    key={r}
                    text={t(`role.${r}`)}
                    checked={dialog.roles.includes(r)}
                    onChange={(e) =>
                      setDialog({
                        ...dialog,
                        roles: e.target.checked ? [...dialog.roles, r] : dialog.roles.filter((x) => x !== r),
                      })
                    }
                  />
                ))}
              </div>
            </Field>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
