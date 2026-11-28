'use client';

import { Bar, Button, CheckBox, Dialog, Input, MessageStrip, Option, Select, Tag, Text, Title } from '@ui5/webcomponents-react';
import Link from 'next/link';
import { useState } from 'react';
import { resetTemplateAction, saveTemplateAction } from '@/app/actions';
import { ErrorStrip, useAction } from '@/components/ui';
import { t } from '@/i18n';
import type { Template, TemplateCriterion, TemplateTask, TemplateWorkstream } from '@/server/templates';

export interface TemplateRow {
  projectType: string;
  customised: boolean;
  tasks: number;
  criteria: number;
}

const MILESTONE_TYPES = ['phase_gate', 'go_live', 'cutover_start', 'data_load', 'uat_signoff', 'training_complete', 'other'];
const CATEGORIES = ['deliverable', 'approval', 'condition', 'technical', 'process'];
const KINDS = ['sap_module', 'business'];
const PARTS = ['tasks', 'criteria', 'workstreams', 'modules'] as const;

/** The list of project types, each with whether this organisation has changed its template. */
export function TemplateList({ orgId, list, canEdit }: { orgId: string; list: TemplateRow[]; canEdit: boolean }) {
  return (
    <div className="stack">
      <Text className="muted">{t('template.text')}</Text>
      {canEdit ? null : <MessageStrip design="Information" hideCloseButton>{t('template.readOnly')}</MessageStrip>}
      <table className="tpl">
        <thead>
          <tr>
            <th>{t('template.type')}</th>
            <th>{t('template.state')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.map((row) => (
            <tr key={row.projectType}>
              <td>
                {t(`projectType.${row.projectType}`)}
                <div className="muted small">{t('template.count', { tasks: row.tasks, criteria: row.criteria })}</div>
              </td>
              <td>{row.customised ? <Tag design="Information">{t('template.own')}</Tag> : <Tag design="Set2" colorScheme="10">{t('template.builtIn')}</Tag>}</td>
              <td>
                <Link href={`/o/${orgId}/admin?section=templates&type=${row.projectType}`}>{canEdit ? t('template.edit') : t('template.view')}</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Rows carry a number of their own so React can tell them apart while they are moved around.
let nextId = 1;
const withId = <T,>(row: T): T & { id: number } => ({ ...row, id: nextId++ });

function bare<T extends { id: number }>(row: T): Omit<T, 'id'> {
  const copy: Omit<T, 'id'> & { id?: number } = { ...row };
  delete copy.id;
  return copy;
}

/** Moves a row one place up or down among the rows of its own group, leaving the other groups where they are. */
function move<T extends { id: number }>(list: T[], id: number, by: -1 | 1, sameGroup: (a: T, b: T) => boolean): T[] {
  const from = list.findIndex((r) => r.id === id);
  let to = from + by;
  while (to >= 0 && to < list.length && !sameGroup(list[from], list[to])) to += by;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

export function TemplateEditor({ orgId, template, canEdit }: { orgId: string; template: Template; canEdit: boolean }) {
  const { run, error, pending } = useAction();
  const [part, setPart] = useState<(typeof PARTS)[number]>('tasks');
  const [tasks, setTasks] = useState(() => template.tasks.map(withId));
  const [criteria, setCriteria] = useState(() => template.criteria.map(withId));
  const [workstreams, setWorkstreams] = useState(() => template.workstreams.map(withId));
  const [modules, setModules] = useState(template.modules);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const ro = !canEdit;

  const touch = () => {
    setDirty(true);
    setSaved(false);
  };
  const patchTask = (id: number, change: Partial<TemplateTask>) => {
    touch();
    setTasks((list) => list.map((r) => (r.id === id ? { ...r, ...change } : r)));
  };
  const patchCriterion = (id: number, change: Partial<TemplateCriterion>) => {
    touch();
    setCriteria((list) => list.map((r) => (r.id === id ? { ...r, ...change } : r)));
  };
  const patchWorkstream = (id: number, change: Partial<TemplateWorkstream>) => {
    touch();
    setWorkstreams((list) => list.map((r) => (r.id === id ? { ...r, ...change } : r)));
  };
  const save = () =>
    run(
      () =>
        saveTemplateAction(orgId, template.projectType, {
          tasks: tasks.map(bare),
          criteria: criteria.map(bare),
          workstreams: workstreams.map(bare),
          modules,
        }),
      () => {
        setDirty(false);
        setSaved(true);
      },
    );

  const rowButtons = (onUp: () => void, onDown: () => void, onRemove: () => void) =>
    ro ? null : (
      <td className="tpl-buttons">
        <Button design="Transparent" icon="slim-arrow-up" tooltip={t('gates.moveUp')} accessibleName={t('gates.moveUp')} onClick={onUp} />
        <Button design="Transparent" icon="slim-arrow-down" tooltip={t('gates.moveDown')} accessibleName={t('gates.moveDown')} onClick={onDown} />
        <Button design="Transparent" icon="delete" tooltip={t('app.remove')} accessibleName={t('app.remove')} onClick={onRemove} />
      </td>
    );

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <Link href={`/o/${orgId}/admin?section=templates`}>← {t('template.back')}</Link>
          <Title level="H2" size="H4" style={{ marginTop: '0.5rem' }}>
            {t(`projectType.${template.projectType}`)}{' '}
            {template.customised ? <Tag design="Information">{t('template.own')}</Tag> : <Tag design="Set2" colorScheme="10">{t('template.builtIn')}</Tag>}
          </Title>
        </div>
        {ro ? null : (
          <div className="row">
            {template.customised ? (
              <Button design="Transparent" disabled={pending} onClick={() => setConfirmReset(true)}>
                {t('template.reset')}
              </Button>
            ) : null}
            <Button design="Emphasized" disabled={pending || !dirty} onClick={save}>
              {t('app.save')}
            </Button>
          </div>
        )}
      </div>
      <Text className="muted">
        {t('template.text')} {t('template.phasesFixed')}
      </Text>
      {confirmReset ? null : <ErrorStrip error={error} />}
      {ro ? <MessageStrip design="Information" hideCloseButton>{t('template.readOnly')}</MessageStrip> : null}
      {saved ? <MessageStrip design="Positive" onClose={() => setSaved(false)}>{t('app.saved')}</MessageStrip> : null}
      {dirty ? <MessageStrip design="Critical" hideCloseButton>{t('template.unsaved')}</MessageStrip> : null}

      <nav className="tabs" style={{ marginBottom: 0 }}>
        {PARTS.map((p) => (
          <a
            key={p}
            href="#"
            aria-current={p === part ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault();
              setPart(p);
            }}
          >
            {t(`template.${p}`)}
          </a>
        ))}
      </nav>

      {part === 'tasks' ? (
        <>
          <Text className="muted small">{t('template.tasksText')}</Text>
          {template.phases.map((phase) => {
            const list = tasks.filter((r) => r.phase_sort === phase.sort);
            return (
              <section key={phase.sort} className="tile">
                <h3>{phase.name}</h3>
                {list.length === 0 ? <p className="muted small">{t('template.noTasks')}</p> : null}
                {list.length > 0 ? (
                  <table className="tpl">
                    <thead>
                      <tr>
                        <th style={{ width: '45%' }}>{t('template.taskName')}</th>
                        <th>{t('template.milestone')}</th>
                        <th>{t('template.startPct')}</th>
                        <th>{t('template.endPct')}</th>
                        {ro ? null : <th />}
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <Input readonly={ro} accessibleName={t('template.taskName')} value={r.name} maxlength={300} onInput={(e) => patchTask(r.id, { name: e.target.value })} />
                          </td>
                          <td>
                            <div className="row" style={{ flexWrap: 'nowrap' }}>
                              <CheckBox
                                accessibleName={t('template.milestone')}
                                disabled={ro}
                                checked={r.is_milestone}
                                onChange={(e) => patchTask(r.id, { is_milestone: e.target.checked, milestone_type: e.target.checked ? (r.milestone_type ?? 'other') : null })}
                              />
                              {r.is_milestone ? (
                                <Select
                                  accessibleName={t('field.milestone_type')}
                                  disabled={ro}
                                  value={r.milestone_type ?? 'other'}
                                  onChange={(e) => patchTask(r.id, { milestone_type: e.detail.selectedOption.value ?? 'other' })}
                                >
                                  {MILESTONE_TYPES.map((m) => (
                                    <Option key={m} value={m}>
                                      {t(`opt.${m}`)}
                                    </Option>
                                  ))}
                                </Select>
                              ) : null}
                            </div>
                          </td>
                          <td>
                            {r.is_milestone ? null : (
                              <Input
                                className="tpl-num"
                                type="Number"
                                readonly={ro}
                                accessibleName={t('template.startPct')}
                                value={String(r.start_pct)}
                                onInput={(e) => patchTask(r.id, { start_pct: Number(e.target.value) })}
                              />
                            )}
                          </td>
                          <td>
                            <Input
                              className="tpl-num"
                              type="Number"
                              readonly={ro}
                              accessibleName={t('template.endPct')}
                              value={String(r.end_pct)}
                              onInput={(e) => patchTask(r.id, { end_pct: Number(e.target.value) })}
                            />
                          </td>
                          {rowButtons(
                            () => {
                              touch();
                              setTasks((l) => move(l, r.id, -1, (a, b) => a.phase_sort === b.phase_sort));
                            },
                            () => {
                              touch();
                              setTasks((l) => move(l, r.id, 1, (a, b) => a.phase_sort === b.phase_sort));
                            },
                            () => {
                              touch();
                              setTasks((l) => l.filter((x) => x.id !== r.id));
                            },
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
                {ro ? null : (
                  <Button
                    style={{ marginTop: '0.5rem' }}
                    onClick={() => {
                      touch();
                      setTasks((l) => [...l, withId({ phase_sort: phase.sort, name: '', is_milestone: false, milestone_type: null, start_pct: 0, end_pct: 100 })]);
                    }}
                  >
                    {t('template.addTask')}
                  </Button>
                )}
              </section>
            );
          })}
        </>
      ) : null}

      {part === 'criteria' ? (
        <>
          <Text className="muted small">{t('template.criteriaText')}</Text>
          {template.gates.map((gate) => {
            const list = criteria.filter((r) => r.gate_code === gate.code);
            return (
              <section key={gate.code} className="tile">
                <h3>
                  {gate.code} · {gate.name}
                </h3>
                {list.length === 0 ? <p className="muted small">{t('template.noCriteria')}</p> : null}
                {list.length > 0 ? (
                  <table className="tpl">
                    <thead>
                      <tr>
                        <th style={{ width: '60%' }}>{t('template.criterion')}</th>
                        <th>{t('gates.category')}</th>
                        <th>{t('gates.mandatory')}</th>
                        {ro ? null : <th />}
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <Input readonly={ro} accessibleName={t('template.criterion')} value={r.text} maxlength={500} onInput={(e) => patchCriterion(r.id, { text: e.target.value })} />
                          </td>
                          <td>
                            <Select
                              accessibleName={t('gates.category')}
                              disabled={ro}
                              value={r.category}
                              onChange={(e) => patchCriterion(r.id, { category: e.detail.selectedOption.value ?? r.category })}
                            >
                              {CATEGORIES.map((c) => (
                                <Option key={c} value={c}>
                                  {t(`criterionCategory.${c}`)}
                                </Option>
                              ))}
                            </Select>
                          </td>
                          <td>
                            <CheckBox accessibleName={t('gates.mandatory')} disabled={ro} checked={r.mandatory} onChange={(e) => patchCriterion(r.id, { mandatory: e.target.checked })} />
                          </td>
                          {rowButtons(
                            () => {
                              touch();
                              setCriteria((l) => move(l, r.id, -1, (a, b) => a.gate_code === b.gate_code));
                            },
                            () => {
                              touch();
                              setCriteria((l) => move(l, r.id, 1, (a, b) => a.gate_code === b.gate_code));
                            },
                            () => {
                              touch();
                              setCriteria((l) => l.filter((x) => x.id !== r.id));
                            },
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
                {ro ? null : (
                  <Button
                    style={{ marginTop: '0.5rem' }}
                    onClick={() => {
                      touch();
                      setCriteria((l) => [...l, withId({ gate_code: gate.code, text: '', category: 'deliverable', mandatory: false })]);
                    }}
                  >
                    {t('template.addCriterion')}
                  </Button>
                )}
              </section>
            );
          })}
        </>
      ) : null}

      {part === 'workstreams' ? (
        <section className="tile">
          <table className="tpl">
            <thead>
              <tr>
                <th style={{ width: '55%' }}>{t('template.workstream')}</th>
                <th>{t('field.kind')}</th>
                {ro ? null : <th />}
              </tr>
            </thead>
            <tbody>
              {workstreams.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Input readonly={ro} accessibleName={t('template.workstream')} value={r.name} maxlength={120} onInput={(e) => patchWorkstream(r.id, { name: e.target.value })} />
                  </td>
                  <td>
                    <Select accessibleName={t('field.kind')} disabled={ro} value={r.kind} onChange={(e) => patchWorkstream(r.id, { kind: e.detail.selectedOption.value ?? r.kind })}>
                      {KINDS.map((k) => (
                        <Option key={k} value={k}>
                          {t(`workstreamKind.${k}`)}
                        </Option>
                      ))}
                    </Select>
                  </td>
                  {rowButtons(
                    () => {
                      touch();
                      setWorkstreams((l) => move(l, r.id, -1, () => true));
                    },
                    () => {
                      touch();
                      setWorkstreams((l) => move(l, r.id, 1, () => true));
                    },
                    () => {
                      touch();
                      setWorkstreams((l) => l.filter((x) => x.id !== r.id));
                    },
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {ro ? null : (
            <Button
              style={{ marginTop: '0.5rem' }}
              onClick={() => {
                touch();
                setWorkstreams((l) => [...l, withId({ name: '', kind: 'sap_module' })]);
              }}
            >
              {t('template.addWorkstream')}
            </Button>
          )}
        </section>
      ) : null}

      {part === 'modules' ? (
        <section className="tile">
          <Text className="muted small">{t('template.modulesText')}</Text>
          <div className="tpl-modules">
            {template.moduleList.map((m) => (
              <CheckBox
                key={m.key}
                text={t(`module.${m.key}`)}
                disabled={ro || !m.can_disable}
                checked={modules[m.key]}
                onChange={(e) => {
                  touch();
                  setModules((all) => ({ ...all, [m.key]: e.target.checked }));
                }}
              />
            ))}
          </div>
        </section>
      ) : null}

      <Dialog
        open={confirmReset}
        headerText={t('template.resetTitle')}
        onClose={() => setConfirmReset(false)}
        footer={
          <Bar
            design="Footer"
            endContent={
              <>
                <Button
                  design="Negative"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => resetTemplateAction(orgId, template.projectType),
                      () => {
                        // The page reloads with the built-in content; start the editor again from it.
                        window.location.assign(`/o/${orgId}/admin?section=templates`);
                      },
                    )
                  }
                >
                  {t('template.reset')}
                </Button>
                <Button design="Transparent" onClick={() => setConfirmReset(false)}>
                  {t('app.cancel')}
                </Button>
              </>
            }
          />
        }
      >
        <div className="stack" style={{ width: 'min(26rem, 80vw)' }}>
          <ErrorStrip error={error} />
          <Text>{t('template.resetText')}</Text>
        </div>
      </Dialog>
    </div>
  );
}
