'use client';

import { Button, MessageStrip, Option, Select, Tag, TextArea } from '@ui5/webcomponents-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  acceptProposalAction,
  rejectProposalAction,
  runHealthAgentAction,
  runRaidAgentAction,
  runReportAgentAction,
  applyReportDraftAction,
} from '@/app/actions';
import { ErrorStrip, HealthTag, useAction } from '@/components/ui';
import { formatDate, formatDateTime, t } from '@/i18n';
import { cutoverAssessment, type CutoverVerdict, type GateVerdict } from '@/lib/agents';
import type { Activity } from '@/lib/delivery';
import type { AgentRun, Proposal } from '@/server/agents';

type Scope = { orgId: string; projectId: string };
type Card = Proposal & { module: string; canAccept: boolean };
const VERDICT_DESIGN = { ready: 'Positive', conditional: 'Critical', not_ready: 'Negative' } as const;
const RISK_DESIGN = { low: 'Positive', medium: 'Critical', high: 'Negative' } as const;

/** Agents: two that work by rules and always run, and AI agents that only ever propose. */
export function AgentsView({
  scope,
  gate,
  activities,
  cutoverNow,
  ai,
  proposals,
  runs,
  draftReports,
}: {
  scope: Scope;
  gate: { name: string; verdict: GateVerdict } | null;
  activities: (Activity & { is_checkpoint?: boolean })[];
  cutoverNow: CutoverVerdict | null;
  ai: { enabled: boolean; configured: boolean; canRun: boolean };
  proposals: Card[];
  runs: AgentRun[];
  draftReports: { id: string; label: string }[];
}) {
  const { run, error, pending } = useAction();
  const [notes, setNotes] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [reportId, setReportId] = useState(draftReports[0]?.id ?? '');
  // The cutover agent measures against the clock of the person looking, as the runbook does.
  const [cutover, setCutover] = useState(cutoverNow);
  useEffect(() => {
    if (activities.length === 0) return;
    const d = new Date();
    setCutover(cutoverAssessment(activities, new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)));
  }, [activities]);
  const base = `/o/${scope.orgId}/p/${scope.projectId}`;
  const aiReady = ai.enabled && ai.configured && ai.canRun;
  const health = runs.find((r) => r.agent === 'health');
  const drafts = runs.filter((r) => r.agent === 'status_report');

  return (
    <div className="stack">
      <ErrorStrip error={error} />
      {notice ? (
        <MessageStrip design="Positive" onClose={() => setNotice(null)}>
          {notice}
        </MessageStrip>
      ) : null}

      <section>
        <h2 className="h2">{t('agents.rules')}</h2>
        <p className="small muted">{t('agents.rulesHint')}</p>
        <div className="grid">
          <div className="tile">
            <h3>{t('agents.gateReadiness')}</h3>
            {gate ? (
              <div className="stack" style={{ gap: '0.5rem' }}>
                <div className="row">
                  <strong>{gate.name}</strong>
                  <Tag design={VERDICT_DESIGN[gate.verdict.verdict]}>{t(`agents.verdict_${gate.verdict.verdict}`)}</Tag>
                  {gate.verdict.metPct !== null ? <span className="muted small">{t('agents.criteriaMet', { pct: gate.verdict.metPct })}</span> : null}
                </div>
                {gate.verdict.openMandatory.length > 0 ? (
                  <div>
                    <div className="small">{t('agents.openMandatory')}</div>
                    <ul className="small">
                      {gate.verdict.openMandatory.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {gate.verdict.openOptional.length > 0 ? <div className="small muted">{t('agents.openOptional', { n: gate.verdict.openOptional.length })}</div> : null}
                <Link href={`${base}/gates`} className="small">
                  {t('agents.openGates')}
                </Link>
              </div>
            ) : (
              <span className="muted small">{t('agents.noGate')}</span>
            )}
          </div>
          <div className="tile">
            <h3>{t('agents.cutover')}</h3>
            {cutover ? (
              <div className="stack" style={{ gap: '0.5rem' }}>
                <div className="row">
                  <Tag design={RISK_DESIGN[cutover.risk]}>{t(`agents.risk_${cutover.risk}`)}</Tag>
                  <span>{cutover.slippageHours > 0 ? t('agents.behind', { n: cutover.slippageHours }) : t('agents.onPlan')}</span>
                </div>
                <div className="small">
                  {t('agents.finish', { planned: formatDateTime(cutover.plannedFinish), projected: formatDateTime(cutover.projectedFinish) })}
                </div>
                <div className="small muted">{t('agents.cutoverCounts', { remaining: cutover.remaining, late: cutover.late, checkpoints: cutover.openCheckpoints })}</div>
                <Link href={`${base}/cutover`} className="small">
                  {t('agents.openCutover')}
                </Link>
              </div>
            ) : (
              <span className="muted small">{t('agents.noRunbook')}</span>
            )}
          </div>
        </div>
      </section>

      <section className="section ai">
        <h2 className="h2">{t('agents.ai')}</h2>
        <p className="small muted">{t('agents.aiHint')}</p>
        {!ai.enabled ? (
          <MessageStrip design="Information" hideCloseButton>
            {t('agents.aiOff')}
          </MessageStrip>
        ) : !ai.configured ? (
          <MessageStrip design="Critical" hideCloseButton>
            {t('agents.aiNotConfigured')}
          </MessageStrip>
        ) : !ai.canRun ? (
          <MessageStrip design="Information" hideCloseButton>
            {t('agents.aiNoPermission')}
          </MessageStrip>
        ) : null}

        {aiReady ? (
          <div className="grid" style={{ marginTop: '0.75rem' }}>
            <div className="tile ai-card">
              <h3>{t('agents.raid')}</h3>
              <p className="small muted">{t('agents.raidHint')}</p>
              <TextArea rows={6} growing growingMaxRows={16} value={notes} placeholder={t('agents.notesPlaceholder')} onInput={(e) => setNotes(e.target.value)} />
              <div className="row" style={{ marginTop: '0.5rem' }}>
                <Button
                  design="Emphasized"
                  disabled={pending || notes.trim().length < 20}
                  onClick={() => run(() => runRaidAgentAction(scope, notes), (r) => { setNotes(''); setNotice(t('agents.raidDone', { proposed: r.proposed, skipped: r.skipped })); })}
                >
                  {pending ? t('agents.working') : t('agents.propose')}
                </Button>
              </div>
            </div>
            <div className="tile ai-card">
              <h3>{t('agents.health')}</h3>
              <p className="small muted">{t('agents.healthHint')}</p>
              <Button disabled={pending} onClick={() => run(() => runHealthAgentAction(scope))}>
                {pending ? t('agents.working') : t('agents.assess')}
              </Button>
              <h3 style={{ marginTop: '1rem' }}>{t('agents.report')}</h3>
              <p className="small muted">{t('agents.reportHint')}</p>
              {draftReports.length === 0 ? (
                <span className="small muted">{t('agents.noDraftReport')}</span>
              ) : (
                <div className="row">
                  <Select accessibleName={t('agents.report')} value={reportId} onChange={(e) => setReportId(e.detail.selectedOption.value ?? '')}>
                    {draftReports.map((r) => (
                      <Option key={r.id} value={r.id}>
                        {r.label}
                      </Option>
                    ))}
                  </Select>
                  <Button disabled={pending || !reportId} onClick={() => run(() => runReportAgentAction(scope, reportId))}>
                    {pending ? t('agents.working') : t('agents.draft')}
                  </Button>
                </div>
              )}
            </div>
          </div>
        ) : null}
      </section>

      <section className="section ai">
        <h2 className="h2">
          {t('agents.inbox')} <span className="muted">({proposals.length})</span>
        </h2>
        <p className="small muted">{t('agents.inboxHint')}</p>
        {proposals.length === 0 ? <div className="tile muted small">{t('agents.inboxEmpty')}</div> : null}
        <div className="grid">
          {proposals.map((p) => (
            <ProposalCard key={p.id} scope={scope} proposal={p} base={base} />
          ))}
        </div>
      </section>

      {health?.result ? (
        <section className="section ai">
          <h2 className="h2">{t('agents.latestHealth')}</h2>
          <div className="tile ai-card stack" style={{ gap: '0.5rem' }}>
            <div className="row">
              <HealthTag health={health.result.rating as 'green' | 'amber' | 'red'} />
              <span className="small muted">{t('agents.opinion', { date: formatDate(health.created_at.slice(0, 10)), name: health.created_by_name ?? '' })}</span>
            </div>
            <p style={{ margin: 0 }}>{String(health.result.summary)}</p>
            {(['concerns', 'warnings', 'next_steps'] as const).map((k) =>
              (health.result![k] as string[]).length > 0 ? (
                <div key={k}>
                  <strong className="small">{t(`agents.${k}`)}</strong>
                  <ul className="small">
                    {(health.result![k] as string[]).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              ) : null,
            )}
          </div>
        </section>
      ) : null}

      {drafts.length > 0 ? (
        <section className="section ai">
          <h2 className="h2">{t('agents.reportDrafts')}</h2>
          {drafts.slice(0, 3).map((d) => (
            <div key={d.id} className="tile ai-card stack" style={{ gap: '0.5rem', marginBottom: '0.75rem' }}>
              <div className="row">
                <strong>{d.input_label}</strong>
                <span className="small muted">{formatDate(d.created_at.slice(0, 10))}</span>
                <span className="spacer" />
                <Button disabled={pending} onClick={() => run(() => applyReportDraftAction(scope, d.id), () => setNotice(t('agents.draftUsed', { report: d.input_label ?? '' })))}>
                  {t('agents.useDraft')}
                </Button>
              </div>
              {(['commentary', 'achievements', 'planned_next', 'decisions_needed'] as const).map((k) => (
                <div key={k} className="small">
                  <strong>{t(`reports.${k}`)}</strong>
                  <p className="report-text">{String(d.result?.[k] ?? '')}</p>
                </div>
              ))}
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}

function ProposalCard({ scope, proposal, base }: { scope: Scope; proposal: Card; base: string }) {
  const { run, error, pending } = useAction();
  const fields = Object.entries(proposal.field_values).filter(([, v]) => v !== null && v !== '');
  const show = (key: string, value: unknown) =>
    ['category', 'severity', 'priority'].includes(key) ? t(`opt.${value}`) : ['probability', 'impact'].includes(key) ? `${value} / 4` : String(value);
  return (
    <div className="tile ai-card stack" style={{ gap: '0.5rem' }}>
      <ErrorStrip error={error} />
      <div className="row">
        <Tag design="Set2" colorScheme="5">
          {t(`agents.kind_${proposal.register_key}`)}
        </Tag>
        <span className="small muted">{t('agents.proposedBy', { agent: t(`agents.name_${proposal.agent}`), date: formatDate(proposal.created_at.slice(0, 10)) })}</span>
      </div>
      <dl className="proposal">
        {fields.map(([key, value]) => (
          <div key={key}>
            <dt>{t(`field.${key}`)}</dt>
            <dd>{show(key, value)}</dd>
          </div>
        ))}
      </dl>
      {proposal.source_quote ? <blockquote className="small muted">“{proposal.source_quote}”</blockquote> : null}
      {proposal.canAccept ? (
        <div className="row">
          <Button design="Emphasized" disabled={pending} onClick={() => run(() => acceptProposalAction(scope, proposal.id))}>
            {t('agents.accept')}
          </Button>
          <Link href={`${base}/${proposal.module}?proposal=${proposal.id}`}>{t('agents.edit')}</Link>
          <span className="spacer" />
          <Button design="Transparent" disabled={pending} onClick={() => run(() => rejectProposalAction(scope, proposal.id))}>
            {t('agents.reject')}
          </Button>
        </div>
      ) : (
        <span className="small muted">{t('agents.cannotAccept')}</span>
      )}
    </div>
  );
}
