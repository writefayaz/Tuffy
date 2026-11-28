'use client';

import { Button, DatePicker, Input, Option, Select, Text, TextArea, Title } from '@ui5/webcomponents-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { createProjectAction } from '@/app/actions';
import { ErrorStrip, Field, useAction } from '@/components/ui';
import { t } from '@/i18n';

interface WizardInfo {
  types: { key: string; phases: number; gates: number; tasks: number; milestones: number }[];
  phases: { sort: number; name: string }[];
  suggestedCode: string;
  currency: string;
}

const STEPS = ['wizard.step1', 'wizard.step2', 'wizard.step3', 'wizard.step4'];
const STATUSES = ['planning', 'in_progress', 'on_hold', 'completed', 'cancelled'];

export function ProjectWizard({ orgId, info }: { orgId: string; info: WizardInfo }) {
  const router = useRouter();
  const { run, error, setError, pending } = useAction();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState({
    projectType: 'new_implementation',
    name: '',
    code: '',
    description: '',
    currentPhase: '1',
    startDate: '',
    endDate: '',
    status: 'planning',
    scopeStatus: '',
    healthOverride: 'green',
    budget: '',
    currency: info.currency,
    contingency: '',
    forecastAtCompletion: '',
  });
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  const type = info.types.find((x) => x.key === form.projectType)!;

  function next() {
    setError(null);
    if (step === 2) {
      if (!form.name.trim()) return setError(t('error.nameRequired'));
      if (!form.startDate || !form.endDate) return setError(t('error.datesRequired'));
      if (form.endDate <= form.startDate) return setError(t('error.endBeforeStart'));
    }
    setStep(step + 1);
  }

  function create() {
    run(
      () =>
        createProjectAction(orgId, {
          ...form,
          currentPhase: Number(form.currentPhase),
          scopeStatus: form.scopeStatus || undefined,
        }),
      (id) => router.push(`/o/${orgId}/p/${id}/summary`),
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <Title level="H1" size="H3">
          {t('wizard.title')}
        </Title>
      </div>
      <ol className="steps">
        {STEPS.map((key, i) => (
          <li key={key} aria-current={i === step ? 'step' : undefined}>
            {t(key)}
          </li>
        ))}
      </ol>

      <div className="wizard">
        <div>
          <ErrorStrip error={error} />

          {step === 0 ? (
            <div className="stack">
              <div className="form">
                <Field label={t('wizard.platform')}>
                  <Input readonly value={t('wizard.platformValue')} />
                </Field>
                <Field label={t('wizard.method')}>
                  <Input readonly value={t('wizard.methodValue')} />
                </Field>
              </div>
              <Text>{t('wizard.platformText')}</Text>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="stack">
              <div className="grid">
                {info.types.map((x) => (
                  <button
                    key={x.key}
                    type="button"
                    className="choice"
                    aria-pressed={x.key === form.projectType}
                    onClick={() => set('projectType')(x.key)}
                  >
                    <strong>{t(`projectType.${x.key}`)}</strong>
                    <span className="muted small">{t(`projectType.${x.key}Text`)}</span>
                  </button>
                ))}
              </div>
              <Text className="muted small">{t('wizard.sameTemplate')}</Text>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="form">
              <Field label={t('wizard.name')} required>
                <Input value={form.name} onInput={(e) => set('name')(e.target.value)} />
              </Field>
              <Field label={t('wizard.code')} hint={t('wizard.codeHint', { code: info.suggestedCode })}>
                <Input value={form.code} placeholder={info.suggestedCode} onInput={(e) => set('code')(e.target.value.toUpperCase())} />
              </Field>
              <Field label={t('wizard.description')} wide>
                <TextArea rows={3} value={form.description} onInput={(e) => set('description')(e.target.value)} />
              </Field>
              <Field label={t('wizard.start')} required>
                <DatePicker formatPattern="yyyy-MM-dd" value={form.startDate} onChange={(e) => set('startDate')(e.detail.value)} />
              </Field>
              <Field label={t('wizard.end')} required>
                <DatePicker formatPattern="yyyy-MM-dd" value={form.endDate} onChange={(e) => set('endDate')(e.detail.value)} />
              </Field>
              <Field label={t('wizard.currentPhase')}>
                <Select value={form.currentPhase} onChange={(e) => set('currentPhase')(e.detail.selectedOption.value ?? '1')}>
                  {info.phases.map((p, i) => (
                    <Option key={p.sort} value={String(i + 1)}>
                      {p.name}
                    </Option>
                  ))}
                </Select>
              </Field>
              <Field label={t('wizard.status')}>
                <Select value={form.status} onChange={(e) => set('status')(e.detail.selectedOption.value ?? 'planning')}>
                  {STATUSES.map((s) => (
                    <Option key={s} value={s}>
                      {t(`status.${s}`)}
                    </Option>
                  ))}
                </Select>
              </Field>
              <Field label={t('wizard.scopeStatus')}>
                <Select value={form.scopeStatus} onChange={(e) => set('scopeStatus')(e.detail.selectedOption.value ?? '')}>
                  <Option value="">{t('app.none')}</Option>
                  {['baselined', 'changed', 'under_review'].map((s) => (
                    <Option key={s} value={s}>
                      {t(`scopeStatus.${s}`)}
                    </Option>
                  ))}
                </Select>
              </Field>
              <Field label={t('wizard.health')} hint={t('wizard.healthHint')}>
                <Select value={form.healthOverride} onChange={(e) => set('healthOverride')(e.detail.selectedOption.value ?? 'green')}>
                  {['green', 'amber', 'red'].map((s) => (
                    <Option key={s} value={s}>
                      {t(`health.${s}`)}
                    </Option>
                  ))}
                </Select>
              </Field>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="stack">
              <Text className="muted">{t('wizard.budgetOptional')}</Text>
              <div className="form">
                <Field label={t('wizard.budget')}>
                  <Input type="Number" value={form.budget} onInput={(e) => set('budget')(e.target.value)} />
                </Field>
                <Field label={t('wizard.currency')}>
                  <Input value={form.currency} maxlength={3} onInput={(e) => set('currency')(e.target.value.toUpperCase())} />
                </Field>
                <Field label={t('wizard.contingency')}>
                  <Input type="Number" value={form.contingency} onInput={(e) => set('contingency')(e.target.value)} />
                </Field>
                <Field label={t('wizard.forecast')} hint={t('wizard.forecastHint')}>
                  <Input type="Number" value={form.forecastAtCompletion} onInput={(e) => set('forecastAtCompletion')(e.target.value)} />
                </Field>
              </div>
            </div>
          ) : null}

          <div className="form-actions">
            <Button design="Transparent" onClick={() => router.push(`/o/${orgId}`)}>
              {t('app.cancel')}
            </Button>
            {step > 0 ? (
              <Button
                onClick={() => {
                  setError(null);
                  setStep(step - 1);
                }}
              >
                {t('app.back')}
              </Button>
            ) : null}
            {step < STEPS.length - 1 ? (
              <Button design="Emphasized" onClick={next}>
                {t('app.next')}
              </Button>
            ) : (
              <Button design="Emphasized" disabled={pending} onClick={create}>
                {t('wizard.create')}
              </Button>
            )}
          </div>
        </div>

        <aside className="tile">
          <h3>{t('wizard.startsWith')}</h3>
          <div className="stack" style={{ gap: '0.25rem' }}>
            <strong>
              {t('wizard.platformValue')} · {t('wizard.methodValue')}
            </strong>
            <span>{t(`projectType.${form.projectType}`)}</span>
            <span>{t('wizard.phases', { n: type.phases })}</span>
            <span>{t('wizard.gates', { n: type.gates })}</span>
            <span>{t('wizard.tasks', { n: type.tasks })}</span>
            <span>{t('wizard.milestones', { n: type.milestones })}</span>
          </div>
        </aside>
      </div>
    </div>
  );
}
