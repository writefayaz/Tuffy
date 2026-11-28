import { addDays, daysBetween, todayIso } from '@/lib/dates';
import { latestCycle, pct, readiness, type Load } from '@/lib/delivery';
import { scheduleHealth, type Rag } from '@/lib/health';
import { portfolioTotals, type PortfolioTotals, type Rate } from '@/lib/portfolio';
import type { Actor } from './actor';
import { audit } from './audit';
import { one, pool, rows, tx } from './db';
import { ValidationError } from './errors';
import { loadForecast } from './money';
import { getAccess, requireAccess, requirePermission } from './permissions';
import { listProjects, loadTasks } from './projects';

// The portfolio: every project the person can open, side by side, with money added up in
// the organisation's reporting currency.

export interface PortfolioRow {
  id: string;
  name: string;
  code: string;
  currency: string;
  health: Rag;
  phase: string | null;
  donePct: number;
  nextMilestone: { name: string; date: string } | null;
  endDate: string;
  daysToEnd: number;
  lastReport: string | null;
  /** Null when the person may not see this project's budget. */
  money: { bac: number; actual: number; eac: number; vac: number; usedPct: number | null; health: Rag; peopleCost: number } | null;
  schedule: { health: Rag; overdueTasks: number; lateMilestones: number; nextGate: { name: string; date: string | null } | null };
  raid: { critical: number; high: number; otherRisks: number; issues: number; blockers: number; overdueActions: number; pending: number };
  quality: { gatesPassed: number; gatesTotal: number; passRate: number | null; defects: number; errorRate: number | null; readiness: number | null };
  resources: { people: number; fte: number; rollOffs: number };
}

export interface Portfolio {
  rows: PortfolioRow[];
  totals: PortfolioTotals;
  rates: Rate[];
  goLivesIn90: number;
  gatesDueIn60: number;
  gatesOverdue: number;
}

export async function listRates(actor: Actor, orgId: string): Promise<Rate[]> {
  await requireAccess(pool(), actor, { orgId });
  const list = await rows<{ currency: string; rate: string; as_of: string }>(pool(), 'SELECT currency, rate, as_of FROM org_exchange_rate WHERE org_id = $1 ORDER BY currency', [orgId]);
  return list.map((r) => ({ currency: r.currency, rate: Number(r.rate), as_of: r.as_of }));
}

/** Sets what one unit of a currency is worth in the reporting currency. A rate of 0 removes it. */
export async function setRate(actor: Actor, orgId: string, input: { currency: string; rate: number; asOf: string }): Promise<void> {
  const currency = String(input.currency ?? '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new ValidationError('error.currencyInvalid');
  if (!Number.isFinite(input.rate) || input.rate < 0 || input.rate > 1e9) throw new ValidationError('error.rateInvalid');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.asOf)) throw new ValidationError('error.datesRequired');
  await tx(async (db) => {
    await requirePermission(db, actor, 'org.manage_settings', { orgId });
    const org = await one<{ reporting_currency: string }>(db, 'SELECT reporting_currency FROM organisation WHERE id = $1', [orgId]);
    if (org!.reporting_currency === currency) throw new ValidationError('error.rateForReporting');
    if (input.rate === 0) await db.query('DELETE FROM org_exchange_rate WHERE org_id = $1 AND currency = $2', [orgId, currency]);
    else {
      await db.query(
        `INSERT INTO org_exchange_rate (org_id, currency, rate, as_of) VALUES ($1, $2, $3, $4)
         ON CONFLICT (org_id, currency) DO UPDATE SET rate = excluded.rate, as_of = excluded.as_of`,
        [orgId, currency, input.rate, input.asOf],
      );
    }
    await audit(db, actor, { orgId, action: 'updated', entityType: 'exchange_rate', entityId: currency, label: currency, details: { rate: input.rate, asOf: input.asOf } });
  });
}

export async function getPortfolio(actor: Actor, orgId: string, today = todayIso()): Promise<Portfolio> {
  const db = pool();
  const [cards, rates, org] = await Promise.all([
    listProjects(actor, orgId),
    listRates(actor, orgId),
    one<{ reporting_currency: string }>(db, 'SELECT reporting_currency FROM organisation WHERE id = $1', [orgId]),
  ]);
  const month = `${today.slice(0, 7)}-01`;
  let gatesDueIn60 = 0;
  let gatesOverdue = 0;

  const list: PortfolioRow[] = [];
  for (const card of cards) {
    const id = card.id;
    const access = await getAccess(db, actor, { orgId, projectId: id });
    const [counts, gates, loads, audiences, tasks, forecast] = await Promise.all([
      one<Record<string, string | null>>(
        db,
        `SELECT
           (SELECT count(*) FROM task WHERE project_id = $1 AND NOT is_milestone AND status <> 'completed' AND end_date < $2) AS overdue_tasks,
           (SELECT count(*) FROM task WHERE project_id = $1 AND is_milestone AND status <> 'completed' AND end_date < $2) AS late_milestones,
           (SELECT count(*) FROM risk WHERE project_id = $1 AND status IN ('open', 'mitigating', 'escalated') AND probability * impact >= 12) AS critical,
           (SELECT count(*) FROM risk WHERE project_id = $1 AND status IN ('open', 'mitigating', 'escalated') AND probability * impact BETWEEN 9 AND 11) AS high,
           (SELECT count(*) FROM risk WHERE project_id = $1 AND status IN ('open', 'mitigating', 'escalated') AND probability * impact < 9) AS other_risks,
           (SELECT count(*) FROM issue WHERE project_id = $1 AND status NOT IN ('resolved', 'closed')) AS issues,
           (SELECT count(*) FROM issue WHERE project_id = $1 AND status NOT IN ('resolved', 'closed') AND blocker) AS blockers,
           (SELECT count(*) FROM action_item WHERE project_id = $1 AND status IN ('open', 'in_progress') AND due_date < $2) AS overdue_actions,
           (SELECT count(*) FROM decision WHERE project_id = $1 AND approval_status = 'pending')
             + (SELECT count(*) FROM change_request WHERE project_id = $1 AND approval_status = 'pending') AS pending,
           (SELECT count(*) FROM test_case WHERE project_id = $1 AND status = 'passed') AS passed,
           (SELECT count(*) FROM test_case WHERE project_id = $1 AND status = 'failed') AS failed,
           (SELECT count(*) FROM test_case c JOIN issue i ON i.id = c.issue_id WHERE c.project_id = $1 AND i.status NOT IN ('resolved', 'closed')) AS defects,
           (SELECT count(*) FROM resource WHERE project_id = $1 AND status = 'active') AS people,
           (SELECT count(*) FROM resource WHERE project_id = $1 AND status <> 'rolled_off' AND end_date BETWEEN $2 AND $2::date + 30) AS roll_offs,
           (SELECT coalesce(sum(m.value / 100 * coalesce(r.fte_pct, 100) / 100), 0) FROM resource_month m JOIN resource r ON r.id = m.resource_id
             WHERE r.project_id = $1 AND r.kind = 'payroll' AND m.month = $3) AS fte,
           (SELECT max(period_end)::text FROM status_report WHERE project_id = $1 AND status = 'final') AS last_report`,
        [id, today, month],
      ),
      rows<{ name: string; planned_date: string | null; status: string }>(db, 'SELECT name, planned_date, status FROM quality_gate WHERE project_id = $1 ORDER BY sort', [id]),
      rows<Load>(db, 'SELECT object_id, cycle, status, extracted, loaded, rejected FROM migration_load WHERE project_id = $1', [id]),
      rows<{ people_to_train: number; trained: number }>(db, 'SELECT people_to_train, trained FROM training_audience WHERE project_id = $1', [id]),
      loadTasks(db, id),
      access.permissions.has('budget.view') ? loadForecast(db, id, today) : null,
    ]);
    const n = (key: string) => Number(counts?.[key] ?? 0);
    const passed = (g: { status: string }) => g.status === 'passed' || g.status === 'conditionally_passed';
    const open = gates.filter((g) => !passed(g));
    gatesOverdue += open.filter((g) => g.planned_date && g.planned_date < today).length;
    gatesDueIn60 += open.filter((g) => g.planned_date && g.planned_date >= today && g.planned_date <= addDays(today, 60)).length;
    list.push({
      id,
      name: card.name,
      code: card.code,
      currency: card.currency,
      health: card.health,
      phase: card.phaseName,
      donePct: card.donePct,
      nextMilestone: card.nextMilestone,
      endDate: card.endDate,
      daysToEnd: daysBetween(today, card.endDate),
      lastReport: counts?.last_report ?? null,
      money: forecast
        ? {
            bac: forecast.bac, actual: forecast.actual, eac: forecast.eac, vac: forecast.vac, usedPct: pct(forecast.actual, forecast.bac), health: forecast.health,
            peopleCost: Math.round(forecast.items.filter((i) => i.kind === 'people' && i.bucket === 'forecast').reduce((s, i) => s + i.amount, 0)),
          }
        : null,
      schedule: {
        health: scheduleHealth(tasks, today).rating,
        overdueTasks: n('overdue_tasks'),
        lateMilestones: n('late_milestones'),
        nextGate: open[0] ? { name: open[0].name, date: open[0].planned_date } : null,
      },
      raid: { critical: n('critical'), high: n('high'), otherRisks: n('other_risks'), issues: n('issues'), blockers: n('blockers'), overdueActions: n('overdue_actions'), pending: n('pending') },
      quality: {
        gatesPassed: gates.length - open.length,
        gatesTotal: gates.length,
        passRate: pct(n('passed'), n('passed') + n('failed')),
        defects: n('defects'),
        errorRate: latestCycle(loads)?.errorRate ?? null,
        readiness: readiness(audiences),
      },
      resources: { people: n('people'), fte: Math.round(n('fte') * 10) / 10, rollOffs: n('roll_offs') },
    });
  }
  return {
    rows: list,
    rates,
    totals: portfolioTotals(list.map((r) => ({ name: r.name, currency: r.currency, money: r.money })), org!.reporting_currency, rates),
    goLivesIn90: list.filter((r) => r.daysToEnd >= 0 && r.daysToEnd <= 90).length,
    gatesDueIn60,
    gatesOverdue,
  };
}
