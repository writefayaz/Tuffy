'use client';

import { Bar, Button, DatePicker, Dialog, MessageStrip, Option, Select, TextArea } from '@ui5/webcomponents-react';
import { useState } from 'react';
import { decideGateAction, updateCriterionAction } from '@/app/actions';
import { ErrorStrip, Field, StatusTag, useAction } from '@/components/ui';
import { t } from '@/i18n';
import { GATE_DECIDED, gateProgress, mandatoryMet } from '@/lib/rules';

interface Gate {
  id: string;
  code: string;
  name: string;
  status: string;
  planned: string;
  decided: string;
  due: string;
  conditions: string | null;
  from_phase: string;
  to_phase: string | null;
  criteria: { id: string; text: string; category: string; status: string; mandatory: boolean }[];
}

const CRITERION_STATUSES = ['not_started', 'in_progress', 'met', 'not_met', 'waived', 'not_applicable'];
type Decision = 'pass' | 'conditional' | 'fail';

export function GatesView({ scope, gates, canCriteria, canDecide }: { scope: { orgId: string; projectId: string }; gates: Gate[]; canCriteria: boolean; canDecide: boolean }) {
  const [selected, setSelected] = useState(gates.find((g) => !GATE_DECIDED.includes(g.status))?.id ?? gates[0]?.id);
  const [dialog, setDialog] = useState<Decision | null>(null);
  const [form, setForm] = useState({ conditions: '', conditionsDue: '', notes: '' });
  const { run, error, setError, pending } = useAction();
  const gate = gates.find((g) => g.id === selected);
  const open = gate ? !GATE_DECIDED.includes(gate.status) || gate.status === 'failed' : false;
  const mandatoryOpen = gate ? gate.criteria.filter((c) => c.mandatory && !['met', 'waived', 'not_applicable'].includes(c.status)).length : 0;

  return (
    <div className="stack">
      <div className="grid grid-tiles">
        {gates.map((g) => (
          <button key={g.id} type="button" className="choice" aria-pressed={g.id === selected} onClick={() => setSelected(g.id)}>
            <span className="muted small">{g.code}</span>
            <strong>{g.name}</strong>
            <StatusTag status={g.status} />
            <br />
            <span className="small">{g.planned ? t('gates.planned', { date: g.planned }) : ''}</span>
            <br />
            <span className="muted small">{t('gates.progress', gateProgress(g.criteria))}</span>
          </button>
        ))}
      </div>

      {gate ? (
        <section className="stack">
          <div className="row">
            <h2 className="h2" style={{ margin: 0 }}>
              {gate.name}
            </h2>
            <StatusTag status={gate.status} />
            <span className="muted small">{gate.to_phase ? t('gates.moves', { from: gate.from_phase, to: gate.to_phase }) : t('gates.closes')}</span>
            <span className="spacer" />
            {canDecide && open ? (
              <>
                <Button design="Negative" onClick={() => setDialog('fail')}>
                  {t('gates.fail')}
                </Button>
                <Button onClick={() => setDialog('conditional')}>{t('gates.conditional')}</Button>
                <Button design="Emphasized" disabled={!mandatoryMet(gate.criteria)} tooltip={t('gates.passHint')} onClick={() => setDialog('pass')}>
                  {t('gates.pass')}
                </Button>
              </>
            ) : null}
          </div>
          {gate.decided ? <span className="small">{t('gates.decided', { date: gate.decided })}</span> : null}
          {gate.conditions ? (
            <MessageStrip design="Critical" hideCloseButton>
              {t('gates.conditionsText', { date: gate.due, text: gate.conditions })}
            </MessageStrip>
          ) : null}
          {open && mandatoryOpen > 0 ? <span className="muted small">{t('gates.mandatoryOpen', { n: mandatoryOpen })}</span> : null}
          {dialog ? null : <ErrorStrip error={error} />}

          <div className="reg-wrap">
            <table className="reg reg-static">
              <thead>
                <tr>
                  <th>{t('gates.criterion')}</th>
                  <th>{t('gates.category')}</th>
                  <th>{t('gates.mandatory')}</th>
                  <th>{t('gates.status')}</th>
                </tr>
              </thead>
              <tbody>
                {gate.criteria.map((c) => (
                  <tr key={c.id}>
                    <td className="reg-title">{c.text}</td>
                    <td>{t(`criterionCategory.${c.category}`)}</td>
                    <td>{c.mandatory ? t('app.yes') : t('app.no')}</td>
                    <td>
                      {canCriteria && open ? (
                        <Select
                          accessibleName={t('gates.status')}
                          value={c.status}
                          disabled={pending}
                          onChange={(e) => run(() => updateCriterionAction(scope, c.id, e.detail.selectedOption.value ?? c.status))}
                        >
                          {CRITERION_STATUSES.map((s) => (
                            <Option key={s} value={s}>
                              {t(`status.${s}`)}
                            </Option>
                          ))}
                        </Select>
                      ) : (
                        <StatusTag status={c.status} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <Dialog
        open={dialog !== null}
        headerText={dialog ? `${t(`gates.${dialog}`)}: ${gate?.name ?? ''}` : ''}
        onClose={() => setDialog(null)}
        footer={
          <Bar
            design="Footer"
            endContent={
              <>
                <Button
                  design="Emphasized"
                  disabled={pending}
                  onClick={() =>
                    gate &&
                    dialog &&
                    run(
                      () => decideGateAction(scope, gate.id, { decision: dialog, ...form }),
                      () => {
                        setDialog(null);
                        setForm({ conditions: '', conditionsDue: '', notes: '' });
                      },
                    )
                  }
                >
                  {dialog ? t(`gates.${dialog}`) : ''}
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
        <div className="stack" style={{ width: 'min(28rem, 80vw)' }}>
          <ErrorStrip error={error} />
          {gate ? <span>{gate.to_phase && dialog !== 'fail' ? t('gates.moves', { from: gate.from_phase, to: gate.to_phase }) : ''}</span> : null}
          {dialog === 'conditional' ? (
            <>
              <Field label={t('gates.conditions')} required>
                <TextArea rows={3} value={form.conditions} onInput={(e) => setForm({ ...form, conditions: e.target.value })} />
              </Field>
              <Field label={t('gates.conditionsDue')} required>
                <DatePicker formatPattern="yyyy-MM-dd" value={form.conditionsDue} onChange={(e) => setForm({ ...form, conditionsDue: e.detail.value })} />
              </Field>
            </>
          ) : null}
          <Field label={t('gates.notes')}>
            <TextArea rows={2} value={form.notes} onInput={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
