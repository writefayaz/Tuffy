// Integration tests against a real PostgreSQL database.
// They wipe the database named by TEST_DATABASE_URL, so never point it at real data.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../scripts/migrate.mjs';
import type { Actor } from '@/server/actor';
import { actorFromToken, setViewAs, signIn, signUp } from '@/server/accounts';
import { closePool, pool, tx } from '@/server/db';
import { NotFoundError, PermissionError, ValidationError } from '@/server/errors';
import { addMember, changeMemberRole, createOrg, listAudit, listMembers, removeMember, updateOrg } from '@/server/orgs';
import { answerApproval, completeActions, convertRiskToIssue, decideGate, deleteCriterion, moveCriterion, saveCriterion, generateRunbook, testCaseToIssue, myWork, requestApproval, setBaseline, updateCriterion, withdrawApproval } from '@/server/delivery';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { addVersion, getVersionFile, listVersions } from '@/server/documents';
import { revisedBudget } from '@/lib/rules';
import { getForecast, listAllocations, loadForecast, setAllocation } from '@/server/money';
import { acceptProposal, listProposals, listRuns, rejectProposal, runHealthAgent, runRaidAgent, runReportAgent, useReportDraft } from '@/server/agents';
import { setModelForTests } from '@/server/ai';
import { createSampleProject } from '@/server/sample';
import { importCutover, importTestCases } from '@/server/sheetImport';
import { setSenderForTests } from '@/server/mail';
import { cancelRequest, canonical, declineRequest, fingerprintOf, listSignable, listSignatureRequests, requestSignatures, sendSigningCode, signRequest } from '@/server/signatures';
import { exportProject, importProject, type ProjectFile } from '@/server/transfer';
import { getTemplate, listTemplates, resetTemplate, saveTemplate, type TemplateContent } from '@/server/templates';
import { REGISTERS } from '@/lib/registers';
import { can } from '@/server/permissions';
import { getPortfolio, setRate } from '@/server/portfolio';
import { addWidget, createDashboard, getDashboard, listDashboards, removeWidget } from '@/server/dashboards';
import { deleteReport, finalizeReport, generateReport, listReports, updateReport } from '@/server/reports';
import { importPlan } from '@/server/planImport';
import { deleteRecord, getLookups, listRecords, saveRecord } from '@/server/records';
import {
  addPhase,
  createProject,
  getProject,
  listGates,
  listProjects,
  listTasks,
  nextRecordId,
  removePhase,
  renamePhase,
  setModule,
  setProjectMember,
  updateProject,
} from '@/server/projects';

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

const PASSWORD = 'correct-horse-battery';
let owner: Actor;
let ownerToken: string;
let orgId: string;
let projectId: string;
const people: Record<string, Actor> = {};

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const r = await pool().query(sql, params);
  return Number(r.rows[0].n);
}

suite('data layer', () => {
  beforeAll(async () => {
    if (!/test/i.test(new URL(url!).pathname)) throw new Error('TEST_DATABASE_URL must name a test database');
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    await admin.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await admin.end();
    await migrate(url);
    process.env.DATABASE_URL = url;
    process.env.ALLOW_SIGNUP = 'false';

    ownerToken = await signUp({ name: 'Olive Owner', email: 'Olive@Example.test', password: PASSWORD });
    owner = (await actorFromToken(ownerToken))!;
    orgId = await createOrg(owner, { name: 'Test Works' });
    for (const role of ['project_manager', 'viewer', 'stakeholder', 'consultant', 'executive_sponsor', 'test_manager']) {
      const userId = await addMember(owner, orgId, {
        name: `Person ${role}`,
        email: `${role}@example.test`,
        role,
        password: PASSWORD,
      });
      people[role] = { userId, name: `Person ${role}`, email: `${role}@example.test` };
    }
    projectId = await createProject(owner, orgId, {
      name: 'S/4HANA Finance Rollout',
      projectType: 'new_implementation',
      startDate: '2027-01-01',
      endDate: '2027-12-31',
      budget: 2500000,
      currency: 'USD',
    });
  });

  afterAll(async () => {
    await closePool();
  });

  describe('accounts', () => {
    it('closes sign-up after the first account', async () => {
      await expect(signUp({ name: 'Late', email: 'late@example.test', password: PASSWORD })).rejects.toMatchObject({
        key: 'error.signUpClosed',
      });
    });
    it('signs in whatever the capitalisation of the email, and rejects a wrong password', async () => {
      const token = await signIn('olive@example.TEST', PASSWORD);
      expect((await actorFromToken(token))?.userId).toBe(owner.userId);
      await expect(signIn('olive@example.test', 'wrong-password')).rejects.toMatchObject({ key: 'error.signInFailed' });
      await expect(signIn('nobody@example.test', PASSWORD)).rejects.toMatchObject({ key: 'error.signInFailed' });
    });
    it('refuses further sign-ins after too many failures, for known and unknown emails alike', async () => {
      const db = (await import('@/server/db')).pool();
      const { SIGN_IN_MAX_FAILURES } = await import('@/server/accounts');
      for (const email of ['olive@example.test', 'guess@example.test']) {
        await db.query('DELETE FROM sign_in_attempt WHERE email = $1', [email]);
        for (let i = 0; i < SIGN_IN_MAX_FAILURES; i += 1) {
          await expect(signIn(email, 'wrong-password')).rejects.toMatchObject({ key: 'error.signInFailed', status: 401 });
        }
        await expect(signIn(email, 'wrong-password')).rejects.toMatchObject({ key: 'error.signInLocked', status: 429 });
      }
      // While locked, even the right password is refused, and the capitalisation makes no difference.
      await expect(signIn('Olive@Example.test', PASSWORD)).rejects.toMatchObject({ key: 'error.signInLocked' });
      // Once the failures are older than the window, sign-in works again and clears the count.
      await db.query(`UPDATE sign_in_attempt SET attempted_at = now() - interval '16 minutes' WHERE email = 'olive@example.test'`);
      await signIn('olive@example.test', PASSWORD);
      const left = await db.query(`SELECT 1 FROM sign_in_attempt WHERE email = 'olive@example.test'`);
      expect(left.rowCount).toBe(0);
    });
    it('rejects short passwords and duplicate emails', async () => {
      await expect(
        addMember(owner, orgId, { name: 'Short', email: 'short@example.test', role: 'viewer', password: 'short' }),
      ).rejects.toMatchObject({ key: 'error.passwordTooShort' });
      await expect(
        addMember(owner, orgId, { name: 'Dup', email: 'viewer@example.test', role: 'viewer', password: PASSWORD }),
      ).rejects.toMatchObject({ key: 'error.alreadyMember' });
    });
  });

  describe('creating a project', () => {
    it('seeds six phases that cover the project dates', async () => {
      const view = await getProject(owner, orgId, projectId);
      expect(view.phases.map((p) => p.name)).toEqual(['Discover', 'Prepare', 'Explore', 'Realize', 'Deploy', 'Run']);
      expect(view.phases[0].start_date).toBe('2027-01-01');
      expect(view.phases[5].end_date).toBe('2027-12-31');
      expect(view.currentPhaseIndex).toBe(0);
      expect(view.project.code).toBe('TW-001');
    });

    it('seeds 24 tasks and 7 milestones inside their phases', async () => {
      const tasks = await listTasks(owner, orgId, projectId);
      expect(tasks.filter((t) => !t.is_milestone)).toHaveLength(24);
      expect(tasks.filter((t) => t.is_milestone)).toHaveLength(7);
      const view = await getProject(owner, orgId, projectId);
      for (const t of tasks) {
        const phase = view.phases.find((p) => p.id === t.phase_id)!;
        expect(t.start_date >= phase.start_date!).toBe(true);
        expect(t.end_date <= phase.end_date!).toBe(true);
      }
      expect(tasks.find((t) => t.milestone_type === 'go_live')!.end_date).toBe(view.phases[4].end_date);
    });

    it('seeds six gates with 29 criteria, the last gate closing the project', async () => {
      const gates = await listGates(owner, orgId, projectId);
      expect(gates.map((g) => g.code)).toEqual(['QG-DISCOVER', 'QG-PREPARE', 'QG-EXPLORE', 'QG-REALIZE', 'QG-DEPLOY', 'QG-RUN']);
      expect(gates.flatMap((g) => g.criteria)).toHaveLength(29);
      expect(gates[5].to_phase).toBeNull();
      expect(gates[0].from_phase).toBe('Discover');
      expect(gates[0].to_phase).toBe('Prepare');
      expect(gates.every((g) => g.criteria.some((c) => c.mandatory))).toBe(true);
    });

    it('seeds workstreams and switches on the modules of a new implementation', async () => {
      expect(await count('SELECT count(*) AS n FROM project_workstream WHERE project_id = $1', [projectId])).toBe(32);
      const view = await getProject(owner, orgId, projectId);
      expect(view.modules).toHaveLength(32);
      // The registers for conversions and upgrades stay off on a new implementation.
      expect(view.modules.filter((m) => !m.enabled).map((m) => m.key).sort()).toEqual(['conversion_runs', 'custom_code', 'service_levels', 'simplification_items', 'waves']);
    });

    it('writes one audit entry for every seeded phase, task, gate and criterion', async () => {
      for (const [table, type, where] of [
        ['phase', "('phase')", 'project_id = $1'],
        ['task', "('task', 'milestone')", 'project_id = $1'],
        ['quality_gate', "('quality_gate')", 'project_id = $1'],
        ['gate_criterion', "('gate_criterion')", 'gate_id IN (SELECT id FROM quality_gate WHERE project_id = $1)'],
      ]) {
        const missing = await count(
          `SELECT count(*) AS n FROM ${table} r WHERE ${where}
             AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.project_id = $1 AND a.action = 'seeded'
                             AND a.entity_type IN ${type} AND a.entity_id = r.id::text AND a.user_id = $2)`,
          [projectId, owner.userId],
        );
        expect(missing, `${table} rows without an audit entry`).toBe(0);
      }
      const lists = await pool().query(
        `SELECT entity_type, details FROM audit_log WHERE project_id = $1 AND entity_type IN ('workstream_list', 'module_list')`,
        [projectId],
      );
      expect(lists.rows).toHaveLength(2);
      expect(lists.rows.find((r) => r.entity_type === 'workstream_list').details.names).toHaveLength(32);
    });

    it('creates a custom project with phases and gates but no tasks', async () => {
      const id = await createProject(owner, orgId, {
        name: 'Custom programme',
        projectType: 'custom',
        startDate: '2027-02-01',
        endDate: '2027-08-01',
      });
      expect(await listTasks(owner, orgId, id)).toHaveLength(0);
      expect(await listGates(owner, orgId, id)).toHaveLength(6);
      expect((await getProject(owner, orgId, id)).project.code).toBe('TW-002');
    });

    it('rejects bad input and saves nothing', async () => {
      const before = await count('SELECT count(*) AS n FROM project');
      const base = { name: 'X', projectType: 'new_implementation', startDate: '2027-01-01', endDate: '2027-06-01' };
      await expect(createProject(owner, orgId, { ...base, name: ' ' })).rejects.toBeInstanceOf(ValidationError);
      await expect(createProject(owner, orgId, { ...base, endDate: '2026-12-31' })).rejects.toMatchObject({
        key: 'error.endBeforeStart',
      });
      await expect(createProject(owner, orgId, { ...base, projectType: 'nope' })).rejects.toMatchObject({
        key: 'error.projectTypeUnknown',
      });
      await expect(createProject(owner, orgId, { ...base, code: 'TW-001' })).rejects.toMatchObject({ key: 'error.codeTaken' });
      await expect(createProject(owner, orgId, { ...base, budget: -5 })).rejects.toMatchObject({ key: 'error.amountInvalid' });
      expect(await count('SELECT count(*) AS n FROM project')).toBe(before);
    });
  });

  describe('permissions in the data layer', () => {
    const scope = () => ({ orgId, projectId });

    it('stops a Viewer from every write', async () => {
      const viewer = people.viewer;
      await setProjectMember(owner, scope(), viewer.userId, ['viewer']);
      const audits = await count('SELECT count(*) AS n FROM audit_log');
      const edit = { name: 'Hacked', startDate: '2027-01-01', endDate: '2027-12-31' };
      await expect(updateProject(viewer, scope(), edit)).rejects.toBeInstanceOf(PermissionError);
      await expect(addPhase(viewer, scope(), 'Extra')).rejects.toBeInstanceOf(PermissionError);
      await expect(setModule(viewer, scope(), 'risks', false)).rejects.toBeInstanceOf(PermissionError);
      await expect(setProjectMember(viewer, scope(), viewer.userId, ['project_manager'])).rejects.toBeInstanceOf(PermissionError);
      await expect(
        createProject(viewer, orgId, { name: 'Nope', projectType: 'custom', startDate: '2027-01-01', endDate: '2027-02-01' }),
      ).rejects.toBeInstanceOf(PermissionError);
      await expect(updateOrg(viewer, orgId, { name: 'Hacked' })).rejects.toBeInstanceOf(PermissionError);
      await expect(
        addMember(viewer, orgId, { name: 'Friend', email: 'friend@example.test', role: 'admin', password: PASSWORD }),
      ).rejects.toBeInstanceOf(PermissionError);
      await expect(changeMemberRole(viewer, orgId, viewer.userId, 'admin')).rejects.toBeInstanceOf(PermissionError);
      await expect(listAudit(viewer, orgId)).rejects.toBeInstanceOf(PermissionError);
      expect((await getProject(owner, orgId, projectId)).project.name).toBe('S/4HANA Finance Rollout');
      expect(await count('SELECT count(*) AS n FROM audit_log')).toBe(audits);
    });

    it('lets a Viewer read', async () => {
      const view = await getProject(people.viewer, orgId, projectId);
      expect(view.access.roles).toEqual(['viewer']);
      expect(view.project.budget).toBe('2500000.00');
    });

    it('hides the budget from a Stakeholder', async () => {
      await setProjectMember(owner, scope(), people.stakeholder.userId, ['stakeholder']);
      const view = await getProject(people.stakeholder, orgId, projectId);
      expect(view.project.budget).toBeNull();
      expect((await listProjects(people.stakeholder, orgId))[0].budget).toBeNull();
    });

    it('hides projects from members who were not added to them', async () => {
      await expect(getProject(people.consultant, orgId, projectId)).rejects.toBeInstanceOf(NotFoundError);
      expect(await listProjects(people.consultant, orgId)).toHaveLength(0);
    });

    it('hides the organisation from outsiders', async () => {
      const outsider = await tx(async (db) => {
        const r = await db.query(
          `INSERT INTO app_user (email, name, password_hash) VALUES ('out@example.test', 'Out Sider', 'x') RETURNING id`,
        );
        return { userId: r.rows[0].id as string, name: 'Out Sider', email: 'out@example.test' };
      });
      await expect(getProject(outsider, orgId, projectId)).rejects.toBeInstanceOf(NotFoundError);
      await expect(listMembers(outsider, orgId)).rejects.toBeInstanceOf(NotFoundError);
    });

    it('lets a project manager edit projects but not the organisation', async () => {
      const pm = people.project_manager;
      await updateProject(pm, scope(), {
        name: 'S/4HANA Finance Rollout',
        description: 'Edited by the PM',
        startDate: '2027-01-01',
        endDate: '2027-12-31',
        healthOverride: 'amber',
      });
      const view = await getProject(pm, orgId, projectId);
      expect(view.project.description).toBe('Edited by the PM');
      expect(view.project.health_override).toBe('amber');
      expect(view.project.budget).toBe('2500000.00');
      await expect(updateOrg(pm, orgId, { name: 'Nope' })).rejects.toBeInstanceOf(PermissionError);
    });

    it('refuses Admin as a project role', async () => {
      await expect(setProjectMember(owner, scope(), people.consultant.userId, ['admin'])).rejects.toMatchObject({
        key: 'error.roleNotForProjects',
      });
    });

    it('unites the permissions of several project roles', async () => {
      const p = people.test_manager;
      await setProjectMember(owner, scope(), p.userId, ['test_manager', 'cutover_manager']);
      expect(await can(pool(), p, 'test.delete', scope())).toBe(true);
      expect(await can(pool(), p, 'cutover.edit', scope())).toBe(true);
      expect(await can(pool(), p, 'migration.edit', scope())).toBe(false);
      expect(await can(pool(), p, 'project.edit', scope())).toBe(false);
    });

    it('gives the sponsor approvals and nothing else', async () => {
      const s = people.executive_sponsor;
      expect(await can(pool(), s, 'gate.decide', scope())).toBe(true);
      expect(await can(pool(), s, 'change.approve', scope())).toBe(true);
      expect(await can(pool(), s, 'task.edit', scope())).toBe(false);
    });

    it('applies "view as role" to an admin and refuses it to others', async () => {
      await setViewAs(ownerToken, owner, orgId, 'viewer');
      const asViewer = (await actorFromToken(ownerToken))!;
      await expect(addPhase(asViewer, scope(), 'Extra')).rejects.toBeInstanceOf(PermissionError);
      expect((await getProject(asViewer, orgId, projectId)).access.viewingAs).toBe('viewer');
      await setViewAs(ownerToken, asViewer, orgId, null);
      const back = (await actorFromToken(ownerToken))!;
      expect(await can(pool(), back, 'project.edit', scope())).toBe(true);

      const pmToken = await signIn('project_manager@example.test', PASSWORD);
      await expect(setViewAs(pmToken, people.project_manager, orgId, 'admin')).rejects.toMatchObject({ status: 403 });
    });
  });

  describe('project settings', () => {
    const scope = () => ({ orgId, projectId });

    it('renames, adds and removes phases, but keeps a phase a gate uses', async () => {
      const view = await getProject(owner, orgId, projectId);
      await renamePhase(owner, scope(), view.phases[0].id, 'Discovery');
      const added = await addPhase(owner, scope(), 'Optimise');
      let phases = (await getProject(owner, orgId, projectId)).phases;
      expect(phases.map((p) => p.name)).toEqual(['Discovery', 'Prepare', 'Explore', 'Realize', 'Deploy', 'Run', 'Optimise']);
      await expect(removePhase(owner, scope(), view.phases[0].id)).rejects.toMatchObject({ key: 'error.phaseUsedByGate' });
      await removePhase(owner, scope(), added);
      phases = (await getProject(owner, orgId, projectId)).phases;
      expect(phases).toHaveLength(6);
    });

    it('switches a module off but never Summary', async () => {
      await setModule(owner, scope(), 'training', false);
      const view = await getProject(owner, orgId, projectId);
      expect(view.modules.find((m) => m.key === 'training')!.enabled).toBe(false);
      await expect(setModule(owner, scope(), 'summary', false)).rejects.toMatchObject({ key: 'error.moduleFixed' });
    });

    it('protects the owner and removes a member from their projects too', async () => {
      await expect(removeMember(owner, orgId, owner.userId)).rejects.toMatchObject({ key: 'error.ownerFixed' });
      await removeMember(owner, orgId, people.stakeholder.userId);
      await expect(getProject(people.stakeholder, orgId, projectId)).rejects.toBeInstanceOf(NotFoundError);
    });

    it('numbers records per project and type', async () => {
      const ids = await tx(async (db) => [
        await nextRecordId(db, 'TW', projectId, 'RISK'),
        await nextRecordId(db, 'TW', projectId, 'RISK'),
        await nextRecordId(db, 'TW', projectId, 'ISS'),
      ]);
      expect(ids).toEqual(['TW-RISK-001', 'TW-RISK-002', 'TW-ISS-001']);
    });
  });

  describe('registers', () => {
    const scope = () => ({ orgId, projectId });
    let riskId: string;

    it('creates a risk with a record number, defaults and an audit entry', async () => {
      riskId = await saveRecord(owner, scope(), 'risk', null, {
        title: 'Legacy data quality is unknown',
        category: 'data_migration',
        probability: '3',
        impact: '4',
        owner_user_id: people.project_manager.userId,
        mitigation: 'Profile the top ten objects in Explore',
      });
      const [risk] = await listRecords(owner, scope(), 'risk');
      expect(risk.record_no).toBe('TW-RISK-003');
      expect(risk.status).toBe('open');
      expect(risk.probability).toBe(3);
      expect(risk.raised_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(await count(`SELECT count(*) AS n FROM audit_log WHERE entity_type = 'risk' AND entity_id = $1 AND action = 'created'`, [riskId])).toBe(1);
    });

    it('rejects missing, invalid and foreign values', async () => {
      const base = { title: 'X', probability: '2', impact: '2' };
      await expect(saveRecord(owner, scope(), 'risk', null, { ...base, title: ' ' })).rejects.toMatchObject({ key: 'error.fieldRequired' });
      await expect(saveRecord(owner, scope(), 'risk', null, { ...base, category: 'nonsense' })).rejects.toMatchObject({ key: 'error.fieldInvalid' });
      await expect(saveRecord(owner, scope(), 'risk', null, { ...base, impact: '5' })).rejects.toMatchObject({ key: 'error.fieldInvalid' });
      await expect(saveRecord(owner, scope(), 'risk', null, { ...base, target_date: '31/12/2027' })).rejects.toMatchObject({ key: 'error.fieldInvalid' });
      // A task from another project is not a valid link.
      const other = (await listProjects(owner, orgId)).find((p) => p.id !== projectId)!;
      const foreignGate = (await listGates(owner, orgId, other.id))[0];
      await expect(saveRecord(owner, scope(), 'risk', null, { ...base, task_id: foreignGate.id })).rejects.toMatchObject({ key: 'error.fieldInvalid' });
      await expect(saveRecord(owner, scope(), 'risk', null, { ...base, status: 'converted' })).rejects.toMatchObject({ key: 'error.convertOnly' });
      await expect(saveRecord(owner, scope(), 'nonsense', null, base)).rejects.toBeInstanceOf(NotFoundError);
    });

    it('records which fields an edit changed, and nothing when nothing changed', async () => {
      const before = await count(`SELECT count(*) AS n FROM audit_log WHERE entity_id = $1`, [riskId]);
      const [risk] = await listRecords(owner, scope(), 'risk');
      await saveRecord(owner, scope(), 'risk', riskId, { ...risk });
      expect(await count(`SELECT count(*) AS n FROM audit_log WHERE entity_id = $1`, [riskId])).toBe(before);
      await saveRecord(owner, scope(), 'risk', riskId, { ...risk, status: 'mitigating' });
      const log = await pool().query(`SELECT details FROM audit_log WHERE entity_id = $1 ORDER BY id DESC LIMIT 1`, [riskId]);
      expect(log.rows[0].details.changed).toEqual(['status']);
    });

    it('applies each role\'s permissions to the registers', async () => {
      const viewer = people.viewer;
      const consultant = people.consultant;
      await setProjectMember(owner, scope(), consultant.userId, ['consultant']);
      await expect(saveRecord(viewer, scope(), 'risk', null, { title: 'No', probability: '1', impact: '1' })).rejects.toBeInstanceOf(PermissionError);
      await expect(saveRecord(consultant, scope(), 'risk', null, { title: 'No', probability: '1', impact: '1' })).rejects.toBeInstanceOf(PermissionError);
      const issueId = await saveRecord(consultant, scope(), 'issue', null, { title: 'Transport failed in QA', reported_by_user_id: consultant.userId });
      await expect(saveRecord(consultant, scope(), 'issue', issueId, { title: 'Edited' })).rejects.toBeInstanceOf(PermissionError);
      await expect(deleteRecord(people.test_manager, scope(), 'issue', issueId)).rejects.toBeInstanceOf(PermissionError);
      await deleteRecord(owner, scope(), 'issue', issueId);
      expect(await listRecords(viewer, scope(), 'issue')).toHaveLength(0);
      expect((await getLookups(viewer, scope())).phase).toHaveLength(6);
    });

    it('converts a risk into a linked issue', async () => {
      const issueId = await convertRiskToIssue(owner, scope(), riskId);
      const issue = (await listRecords(owner, scope(), 'issue')).find((i) => i.id === issueId)!;
      expect(issue.severity).toBe('critical');
      expect(issue.priority).toBe('critical');
      expect(issue.source_risk_id).toBe(riskId);
      expect(issue.assignee_user_id).toBe(people.project_manager.userId);
      expect(String(issue.description)).toContain('Profile the top ten objects');
      expect((await listRecords(owner, scope(), 'risk')).find((r) => r.id === riskId)!.status).toBe('converted');
      await expect(convertRiskToIssue(owner, scope(), riskId)).rejects.toMatchObject({ key: 'error.alreadyConverted' });
    });

    it('needs a resolution to close an issue', async () => {
      const [issue] = await listRecords(owner, scope(), 'issue');
      await expect(saveRecord(owner, scope(), 'issue', issue.id, { ...issue, status: 'closed' })).rejects.toMatchObject({ key: 'error.resolutionRequired' });
      await saveRecord(owner, scope(), 'issue', issue.id, { ...issue, status: 'closed', resolution: 'Cleansed at source' });
      expect((await listRecords(owner, scope(), 'issue'))[0].resolution_date).toMatch(/^\d{4}/);
    });

    it('lets an assignee complete their own action and nobody else\'s', async () => {
      const consultant = people.consultant;
      const mine = await saveRecord(owner, scope(), 'action', null, { description: 'Send the data profile', assignee_user_id: consultant.userId, due_date: '2027-02-01' });
      const theirs = await saveRecord(owner, scope(), 'action', null, { description: 'Book the workshop', assignee_user_id: owner.userId, due_date: '2027-02-01' });
      await expect(completeActions(consultant, scope(), [theirs])).rejects.toBeInstanceOf(PermissionError);
      expect(await completeActions(consultant, scope(), [mine])).toBe(1);
      const done = (await listRecords(owner, scope(), 'action')).find((a) => a.id === mine)!;
      expect(done.status).toBe('completed');
      expect(done.completed_date).toMatch(/^\d{4}/);
      expect(await completeActions(owner, scope(), [mine, theirs])).toBe(1);
    });

    it('edits and reschedules plan tasks, with a milestone on one day', async () => {
      const view = await getProject(owner, orgId, projectId);
      const id = await saveRecord(owner, scope(), 'task', null, {
        name: 'Extra workshop', phase_id: view.phases[2].id, start_date: '2027-03-01', end_date: '2027-03-05', status: 'completed', progress: '10',
      });
      let task = (await listRecords(owner, scope(), 'task')).find((x) => x.id === id)!;
      expect(task.progress).toBe(100);
      await expect(saveRecord(owner, scope(), 'task', id, { ...task, end_date: '2027-02-01' })).rejects.toMatchObject({ key: 'error.endBeforeStart' });
      await saveRecord(owner, scope(), 'task', id, { ...task, is_milestone: true, milestone_type: 'other' });
      task = (await listRecords(owner, scope(), 'task')).find((x) => x.id === id)!;
      expect(task.start_date).toBe(task.end_date);
      await expect(saveRecord(people.test_manager, scope(), 'task', id, { ...task })).rejects.toBeInstanceOf(PermissionError);
      expect(await setBaseline(owner, scope())).toBeGreaterThan(30);
      expect((await listRecords(owner, scope(), 'task')).every((x) => x.baseline_end === x.end_date)).toBe(true);
      await deleteRecord(owner, scope(), 'task', id);
    });
  });

  describe('plan import', () => {
    const scope = () => ({ orgId, projectId });
    const row = (name: string, more: Record<string, unknown> = {}) => ({ name, start_date: '2027-04-05', end_date: '2027-04-09', ...more });
    const taskCount = () => count('SELECT count(*) AS n FROM task WHERE project_id = $1', [projectId]);

    it('adds tasks after the existing ones, with the form\'s rules and an audit entry each', async () => {
      const before = await taskCount();
      const view = await getProject(owner, orgId, projectId);
      const result = await importPlan(people.project_manager, scope(), {
        source: 'plan.xlsx',
        replace: false,
        rows: [
          row('Imported one', { phase_id: view.phases[1].id, assignee_user_id: people.consultant.userId, status: 'completed', progress: 20 }),
          row('Imported gate', { is_milestone: true, milestone_type: 'go_live', start_date: '2027-04-01' }),
        ],
      });
      expect(result).toEqual({ created: 2, deleted: 0 });
      expect(await taskCount()).toBe(before + 2);
      const tasks = await listRecords(owner, scope(), 'task');
      const one = tasks.find((x) => x.name === 'Imported one')!;
      const gate = tasks.find((x) => x.name === 'Imported gate')!;
      expect(one).toMatchObject({ progress: 100, priority: 'medium', phase_id: view.phases[1].id, created_by: people.project_manager.userId });
      expect(gate).toMatchObject({ is_milestone: true, start_date: '2027-04-09', end_date: '2027-04-09' });
      expect(Number(gate.sort)).toBe(Number(one.sort) + 1);
      expect(await count(`SELECT count(*) AS n FROM audit_log WHERE entity_type = 'task' AND action = 'created' AND details->>'import' = 'plan.xlsx'`)).toBe(2);
    });

    it('saves nothing when one row is refused, and names the row', async () => {
      const before = await taskCount();
      const view = await getProject(owner, orgId, projectId);
      // A phase of another project in the same organisation.
      const foreign = await pool().query('SELECT id FROM phase WHERE project_id <> $1 LIMIT 1', [projectId]);
      const foreignPhase = foreign.rows[0].id as string;
      const attempt = (bad: Record<string, unknown>) =>
        importPlan(owner, scope(), { source: 'bad.csv', replace: false, rows: [row('Good', { phase_id: view.phases[0].id }), row('Bad', bad)] });
      await expect(attempt({ end_date: '2027-01-01' })).rejects.toMatchObject({ key: 'error.importRow', vars: { n: 2 } });
      await expect(attempt({ phase_id: foreignPhase })).rejects.toMatchObject({ key: 'error.importRow' });
      await expect(attempt({ status: 'sideways' })).rejects.toBeInstanceOf(ValidationError);
      await expect(attempt({ name: '' })).rejects.toBeInstanceOf(ValidationError);
      await expect(importPlan(owner, scope(), { source: 'x', replace: false, rows: [] })).rejects.toMatchObject({ key: 'error.importEmpty' });
      await expect(importPlan(owner, scope(), { source: 'x', replace: false, rows: Array.from({ length: 2001 }, (_, i) => row(`T${i}`)) }))
        .rejects.toMatchObject({ key: 'error.importTooMany' });
      expect(await taskCount()).toBe(before);
    });

    it('is closed to roles without the import permission, and to other organisations', async () => {
      const input = { source: 'x.csv', replace: false, rows: [row('Sneaky')] };
      await expect(importPlan(people.test_manager, scope(), input)).rejects.toBeInstanceOf(PermissionError);
      await expect(importPlan(people.viewer, scope(), input)).rejects.toBeInstanceOf(PermissionError);
      const found = await pool().query(`SELECT id FROM app_user WHERE email = 'out@example.test'`);
      const outsider: Actor = { userId: found.rows[0].id, name: 'Out Sider', email: 'out@example.test' };
      await expect(importPlan(outsider, scope(), input)).rejects.toBeInstanceOf(NotFoundError);
    });

    it('replaces the plan, keeps linked risks and imports a large file in one go', async () => {
      const before = await taskCount();
      const victim = (await listRecords(owner, scope(), 'task'))[0];
      const riskId = await saveRecord(owner, scope(), 'risk', null, { title: 'Linked to a task', task_id: victim.id });
      const result = await importPlan(owner, scope(), {
        source: 'big.xml',
        replace: true,
        rows: Array.from({ length: 450 }, (_, i) => row(`Bulk ${i + 1}`)),
      });
      expect(result).toEqual({ created: 450, deleted: before });
      const tasks = await listRecords(owner, scope(), 'task');
      expect(tasks).toHaveLength(450);
      expect(new Set(tasks.map((x) => x.sort)).size).toBe(450);
      expect((await listRecords(owner, scope(), 'risk')).find((x) => x.id === riskId)!.task_id).toBeNull();
      expect(await count(`SELECT count(*) AS n FROM audit_log WHERE entity_type = 'task' AND action = 'deleted' AND details->>'import' = 'big.xml'`)).toBe(before);
    });
  });

  describe('scope, build and documents', () => {
    const scope = () => ({ orgId, projectId });
    const pm = () => people.project_manager;
    const sponsor = () => people.executive_sponsor;
    const find = async (register: string, id: string) => (await listRecords(owner, scope(), register)).find((x) => x.id === id)!;

    it('starts a system conversion and an upgrade from their own templates', async () => {
      const make = (projectType: string) => createProject(owner, orgId, { name: `Type ${projectType}`, projectType, startDate: '2027-01-01', endDate: '2027-12-31' });
      const on = async (id: string) => (await getProject(owner, orgId, id)).modules.filter((m) => m.enabled).map((m) => m.key);
      const conversion = await make('system_conversion');
      let tasks = await listTasks(owner, orgId, conversion);
      expect([tasks.filter((x) => !x.is_milestone).length, tasks.filter((x) => x.is_milestone).length]).toEqual([25, 7]);
      expect(tasks.some((x) => x.name === 'Convert the production system')).toBe(true);
      expect(await on(conversion)).toEqual(expect.arrayContaining(['conversion_runs', 'simplification_items', 'custom_code', 'scope']));
      const gates = await listGates(owner, orgId, conversion);
      expect(gates).toHaveLength(6);
      expect(gates.flatMap((g) => g.criteria)).toHaveLength(29);

      const upgrade = await make('upgrade');
      tasks = await listTasks(owner, orgId, upgrade);
      expect([tasks.filter((x) => !x.is_milestone).length, tasks.filter((x) => x.is_milestone).length]).toEqual([20, 6]);
      const modules = await on(upgrade);
      expect(modules).toEqual(expect.arrayContaining(['conversion_runs', 'custom_code']));
      for (const off of ['scope', 'migration', 'training', 'simplification_items']) expect(modules).not.toContain(off);
      expect(await count('SELECT count(*) AS n FROM project_workstream WHERE project_id = $1', [upgrade])).toBe(32);
      const runId = await saveRecord(owner, { orgId, projectId: upgrade }, 'conversion_run', null, { title: 'Sandbox upgrade', run_type: 'sandbox', planned_downtime_hours: '36.5' });
      expect((await listRecords(owner, { orgId, projectId: upgrade }, 'conversion_run'))[0]).toMatchObject({ id: runId, record_no: expect.stringMatching(/-RUN-001$/), planned_downtime_hours: '36.50' });
      await setProjectMember(owner, { orgId, projectId: upgrade }, people.test_manager.userId, ['test_manager']);
      await expect(saveRecord(people.test_manager, { orgId, projectId: upgrade }, 'custom_code_item', null, { title: 'ZFI_REPORT' })).rejects.toBeInstanceOf(PermissionError);
    });

    it('keeps the scope register to those who may edit scope', async () => {
      const id = await saveRecord(pm(), scope(), 'scope', null, { title: 'Order to cash for the UAE entity', in_baseline: true });
      expect(await find('scope', id)).toMatchObject({ category: 'in_scope', priority: 'must_have', status: 'pending_review', in_baseline: true });
      await expect(saveRecord(people.consultant, scope(), 'scope', id, { title: 'Mine now' })).rejects.toBeInstanceOf(PermissionError);
    });

    it('sends a change request through approval and adds its money to the revised budget', async () => {
      const input = { title: 'Add intercompany billing', description: 'Requested by finance', change_type: 'scope_addition', requested_by_user_id: pm().userId, budget_impact: '50000', timeline_impact_days: '10' };
      const id = await saveRecord(pm(), scope(), 'change', null, input);
      expect((await find('change', id)).record_no).toMatch(/-CR-001$/);
      await expect(saveRecord(pm(), scope(), 'change', id, { ...input, status: 'implemented' })).rejects.toMatchObject({ key: 'error.implementNeedsApproval' });
      expect(revisedBudget(2_500_000, (await listRecords(owner, scope(), 'change')) as never)).toBe(2_500_000);

      await requestApproval(pm(), scope(), 'change', id, sponsor().userId);
      expect(await find('change', id)).toMatchObject({ status: 'under_review', approval_status: 'pending' });
      expect((await myWork(sponsor(), orgId)).approvals.map((a) => [a.id, a.module])).toContainEqual([id, 'changes']);
      await expect(saveRecord(owner, scope(), 'change', id, { ...input, status: 'approved' })).rejects.toMatchObject({ key: 'error.approvalPending' });
      await expect(answerApproval(pm(), scope(), 'change', id, 'approve')).rejects.toBeInstanceOf(PermissionError);
      await answerApproval(sponsor(), scope(), 'change', id, 'approve', 'Within contingency');

      const approved = await find('change', id);
      expect(approved).toMatchObject({ status: 'approved', approval_status: 'approved', approved_by_user_id: sponsor().userId, budget_impact: '50000.00' });
      expect(approved.approved_date).toBeTruthy();
      expect(revisedBudget(2_500_000, (await listRecords(owner, scope(), 'change')) as never)).toBe(2_550_000);

      // Once decided, the figure is fixed for everyone but approvers.
      await setProjectMember(owner, scope(), people.consultant.userId, ['consultant', 'change_manager']);
      await expect(saveRecord(people.consultant, scope(), 'change', id, { ...approved, budget_impact: '1' })).rejects.toBeInstanceOf(PermissionError);
      await saveRecord(pm(), scope(), 'change', id, { ...approved, status: 'implemented' });
      expect(revisedBudget(2_500_000, (await listRecords(owner, scope(), 'change')) as never)).toBe(2_550_000);
      await setProjectMember(owner, scope(), people.consultant.userId, ['consultant']);
    });

    it('hides the money on a change request from roles that cannot see the budget', async () => {
      const userId = await addMember(owner, orgId, { name: 'Sam Stakeholder', email: 'sam.stakeholder@example.test', role: 'stakeholder', password: PASSWORD });
      await setProjectMember(owner, scope(), userId, ['stakeholder']);
      const seen = await listRecords({ userId, name: 'Sam Stakeholder', email: 'sam.stakeholder@example.test' }, scope(), 'change');
      expect(seen).toHaveLength(1);
      expect(seen[0].budget_impact).toBeNull();
      expect(seen[0].timeline_impact_days).toBe(10);
    });

    let docId: string;
    let buildId: string;

    it('lets a consultant edit the WRICEF objects they own, and no others', async () => {
      const view = await getProject(owner, orgId, projectId);
      const ws = (await getLookups(owner, scope())).workstream[0].id;
      const base = { object_type: 'interface', workstream_id: ws };
      await expect(saveRecord(people.consultant, scope(), 'build', null, { ...base, title: 'Not allowed' })).rejects.toBeInstanceOf(PermissionError);
      await expect(saveRecord(owner, scope(), 'build', null, { title: 'No workstream', object_type: 'report' })).rejects.toMatchObject({ key: 'error.fieldRequired' });
      buildId = await saveRecord(owner, scope(), 'build', null, { ...base, title: 'Bank statement interface', technical_owner_user_id: people.consultant.userId });
      const other = await saveRecord(owner, scope(), 'build', null, { ...base, title: 'Dunning form', object_type: 'form' });
      expect(await find('build', buildId)).toMatchObject({ record_no: expect.stringMatching(/-WR-001$/), complexity: 'medium', fs_status: 'not_started' });
      await saveRecord(people.consultant, scope(), 'build', buildId, { ...(await find('build', buildId)), dev_status: 'in_progress', transport_dev: 'DEVK900123' });
      expect(await find('build', buildId)).toMatchObject({ dev_status: 'in_progress', transport_dev: 'DEVK900123' });
      await expect(saveRecord(people.consultant, scope(), 'build', other, { ...(await find('build', other)), notes: 'x' })).rejects.toBeInstanceOf(PermissionError);
      await expect(deleteRecord(people.consultant, scope(), 'build', buildId)).rejects.toBeInstanceOf(PermissionError);
      expect(view.modules.find((m) => m.key === 'build')!.enabled).toBe(true);
    });

    it('moves a WRICEF stage when its specification document changes status', async () => {
      docId = await saveRecord(owner, scope(), 'document', null, { title: 'FS: bank statement interface', doc_type: 'functional_spec' });
      // Linking the document takes the stage out of manual control.
      await saveRecord(owner, scope(), 'build', buildId, { ...(await find('build', buildId)), fs_document_id: docId, fs_status: 'approved' });
      expect((await find('build', buildId)).fs_status).toBe('in_progress');
      const doc = await find('document', docId);
      await saveRecord(owner, scope(), 'document', docId, { ...doc, status: 'in_review' });
      expect((await find('build', buildId)).fs_status).toBe('reviewed');
      await saveRecord(owner, scope(), 'document', docId, { ...doc, status: 'approved' });
      const build = await find('build', buildId);
      expect(build.fs_status).toBe('approved');
      expect(build.ts_status).toBe('not_started');
      expect(await count(`SELECT count(*) AS n FROM audit_log WHERE entity_type = 'build' AND entity_id = $1 AND details->>'fromDocument' = $2`, [buildId, docId])).toBe(2);
      // Archiving the document leaves the stage where it was.
      await saveRecord(owner, scope(), 'document', docId, { ...doc, status: 'archived' });
      expect((await find('build', buildId)).fs_status).toBe('approved');
    });

    it('stores files as versions and serves them back to project members only', async () => {
      process.env.STORAGE_DIR = mkdtempSync(path.join(tmpdir(), 'tuffy-test-'));
      const bytes = (text: string) => new TextEncoder().encode(text);
      expect(await addVersion(people.consultant, scope(), docId, { fileName: '../../etc/FS v1.docx', bytes: bytes('first draft') })).toBe(1);
      expect(await addVersion(owner, scope(), docId, { fileName: 'FS v2.docx', bytes: bytes('second draft'), note: 'After review' })).toBe(2);
      const versions = (await listVersions(owner, scope())).filter((v) => v.document_id === docId);
      expect(versions.map((v) => [v.version, v.file_name, v.uploader])).toEqual([[2, 'FS v2.docx', 'Olive Owner'], [1, 'FS v1.docx', 'Person consultant']]);
      expect((await find('document', docId)).version).toBe(2);
      const file = await getVersionFile(people.viewer, scope(), versions[1].id);
      expect([file.fileName, file.bytes.toString()]).toEqual(['FS v1.docx', 'first draft']);

      await expect(addVersion(people.viewer, scope(), docId, { fileName: 'x.txt', bytes: bytes('x') })).rejects.toBeInstanceOf(PermissionError);
      await expect(addVersion(owner, scope(), docId, { fileName: 'empty.txt', bytes: new Uint8Array() })).rejects.toMatchObject({ key: 'error.fileEmpty' });
      const found = await pool().query(`SELECT id FROM app_user WHERE email = 'out@example.test'`);
      const outsider: Actor = { userId: found.rows[0].id, name: 'Out Sider', email: 'out@example.test' };
      await expect(getVersionFile(outsider, scope(), versions[0].id)).rejects.toBeInstanceOf(NotFoundError);
      // A version of another project is not reachable through this one.
      const otherProject = (await pool().query('SELECT id FROM project WHERE id <> $1 LIMIT 1', [projectId])).rows[0].id as string;
      await expect(getVersionFile(owner, { orgId, projectId: otherProject }, versions[0].id)).rejects.toBeInstanceOf(NotFoundError);

      // Deleting the document removes its files and unlinks the WRICEF object.
      await deleteRecord(owner, scope(), 'document', docId);
      await expect(getVersionFile(owner, scope(), versions[0].id)).rejects.toBeInstanceOf(NotFoundError);
      expect((await find('build', buildId)).fs_document_id).toBeNull();
    });

    it('links tasks, and refuses a link to itself, a duplicate and a loop', async () => {
      const [a, b, c] = await listRecords(owner, scope(), 'task');
      const link = (from: string, to: string, more = {}) => saveRecord(pm(), scope(), 'dependency', null, { predecessor_id: from, successor_id: to, ...more });
      const id = await link(a.id, b.id, { lag_days: '2' });
      await link(b.id, c.id, { dep_type: 'ss' });
      expect(await find('dependency', id)).toMatchObject({ dep_type: 'fs', lag_days: 2 });
      await expect(link(a.id, a.id)).rejects.toMatchObject({ key: 'error.dependencySelf' });
      await expect(link(a.id, b.id)).rejects.toMatchObject({ key: 'error.dependencyExists' });
      await expect(link(c.id, a.id)).rejects.toMatchObject({ key: 'error.dependencyLoop' });
      await expect(link(a.id, '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ key: 'error.fieldInvalid' });
      await expect(saveRecord(people.viewer, scope(), 'dependency', null, { predecessor_id: a.id, successor_id: c.id })).rejects.toBeInstanceOf(PermissionError);
      const log = await pool().query(`SELECT entity_label FROM audit_log WHERE entity_type = 'dependency' AND entity_id = $1`, [id]);
      expect(log.rows[0].entity_label).toBe(`${a.name} → ${b.name}`);
      // Editing a link does not trip over itself.
      await saveRecord(pm(), scope(), 'dependency', id, { ...(await find('dependency', id)), lag_days: '0' });
      expect((await find('dependency', id)).lag_days).toBe(0);
    });
  });

  describe('approvals', () => {
    const scope = () => ({ orgId, projectId });
    let decisionId: string;
    const sponsor = () => people.executive_sponsor;

    it('sends a decision to a named approver and blocks other routes while it waits', async () => {
      decisionId = await saveRecord(owner, scope(), 'decision', null, {
        title: 'Use the standard credit check', description: 'No custom credit logic', category: 'process_design',
      });
      await requestApproval(owner, scope(), 'decision', decisionId, sponsor().userId);
      const d = (await listRecords(owner, scope(), 'decision'))[0];
      expect(d.status).toBe('under_review');
      expect(d.approval_status).toBe('pending');
      await expect(saveRecord(owner, scope(), 'decision', decisionId, { ...d, status: 'approved' })).rejects.toMatchObject({ key: 'error.approvalPending' });
      await expect(requestApproval(owner, scope(), 'decision', decisionId, owner.userId)).rejects.toMatchObject({ key: 'error.approvalPending' });
      await expect(answerApproval(owner, scope(), 'decision', decisionId, 'approve')).rejects.toBeInstanceOf(PermissionError);
      expect((await myWork(sponsor(), orgId)).approvals.map((a) => a.id)).toEqual([decisionId]);
    });

    it('returns the decision for changes, then approves it on the second round', async () => {
      await answerApproval(sponsor(), scope(), 'decision', decisionId, 'request_changes', 'Add the exposure limit');
      let d = (await listRecords(owner, scope(), 'decision'))[0];
      expect([d.status, d.approval_status, d.approval_comment]).toEqual(['proposed', 'changes_requested', 'Add the exposure limit']);
      await requestApproval(owner, scope(), 'decision', decisionId, sponsor().userId);
      await withdrawApproval(owner, scope(), 'decision', decisionId);
      await expect(answerApproval(sponsor(), scope(), 'decision', decisionId, 'approve')).rejects.toMatchObject({ key: 'error.noApprovalPending' });
      await requestApproval(owner, scope(), 'decision', decisionId, sponsor().userId);
      await answerApproval(sponsor(), scope(), 'decision', decisionId, 'approve');
      d = (await listRecords(owner, scope(), 'decision'))[0];
      expect([d.status, d.approval_status, d.decided_by_user_id]).toEqual(['approved', 'approved', sponsor().userId]);
      expect((await myWork(sponsor(), orgId)).approvals).toHaveLength(0);
    });

    it('lets only approving roles decide a record that has no named approver', async () => {
      const id = await saveRecord(people.test_manager, scope(), 'decision', null, { title: 'Retest scope', description: 'Regression only', category: 'other' });
      const d = (await listRecords(owner, scope(), 'decision')).find((x) => x.id === id)!;
      await expect(saveRecord(people.test_manager, scope(), 'decision', id, { ...d, status: 'approved' })).rejects.toBeInstanceOf(PermissionError);
      await saveRecord(people.project_manager, scope(), 'decision', id, { ...d, status: 'approved' });
      await expect(saveRecord(owner, scope(), 'decision', id, { ...d, status: 'superseded' })).rejects.toMatchObject({ key: 'error.supersededByRequired' });
    });
  });

  describe('quality gates', () => {
    const scope = () => ({ orgId, projectId });

    it('follows its criteria, refuses to pass with a mandatory criterion open, then passes and moves the phase', async () => {
      let gate = (await listGates(owner, orgId, projectId))[0];
      await expect(updateCriterion(people.viewer, scope(), gate.criteria[0].id, { status: 'met' })).rejects.toBeInstanceOf(PermissionError);
      await updateCriterion(owner, scope(), gate.criteria[0].id, { status: 'met' });
      gate = (await listGates(owner, orgId, projectId))[0];
      expect(gate.status).toBe('in_progress');
      await expect(decideGate(owner, scope(), gate.id, { decision: 'pass' })).rejects.toMatchObject({ key: 'error.mandatoryOpen' });
      await expect(decideGate(people.test_manager, scope(), gate.id, { decision: 'fail' })).rejects.toBeInstanceOf(PermissionError);
      await expect(decideGate(owner, scope(), gate.id, { decision: 'conditional', conditions: 'Sign the SOW' })).rejects.toMatchObject({ key: 'error.conditionsDueFuture' });

      for (const c of gate.criteria.slice(1)) await updateCriterion(owner, scope(), c.id, { status: c.mandatory ? 'met' : 'waived' });
      gate = (await listGates(owner, orgId, projectId))[0];
      expect(gate.status).toBe('ready_for_review');

      await decideGate(people.executive_sponsor, scope(), gate.id, { decision: 'pass' });
      gate = (await listGates(owner, orgId, projectId))[0];
      expect(gate.status).toBe('passed');
      const view = await getProject(owner, orgId, projectId);
      expect(view.phases[view.currentPhaseIndex].name).toBe('Prepare');
      await expect(decideGate(owner, scope(), gate.id, { decision: 'fail' })).rejects.toMatchObject({ key: 'error.alreadyDecided' });
    });

    it('passes with conditions, and a failed gate leaves the phase where it was', async () => {
      const gates = await listGates(owner, orgId, projectId);
      await decideGate(owner, scope(), gates[1].id, { decision: 'fail', notes: 'Team not released' });
      expect((await getProject(owner, orgId, projectId)).currentPhaseIndex).toBe(1);
      await decideGate(owner, scope(), gates[1].id, { decision: 'conditional', conditions: 'Release the team by month end', conditionsDue: '2099-01-01' });
      const view = await getProject(owner, orgId, projectId);
      expect(view.phases[view.currentPhaseIndex].name).toBe('Explore');
      expect((await listGates(owner, orgId, projectId))[1].status).toBe('conditionally_passed');
    });
  });

  describe('delivery modules', () => {
    const scope = () => ({ orgId, projectId });
    const pm = () => people.project_manager;
    const find = async (register: string, id: string) => (await listRecords(owner, scope(), register)).find((x) => x.id === id)!;

    it('starts a phased rollout and a support contract from their own templates', async () => {
      const make = (projectType: string) => createProject(owner, orgId, { name: `Type ${projectType}`, projectType, startDate: '2027-01-01', endDate: '2027-12-31' });
      const on = async (id: string) => (await getProject(owner, orgId, id)).modules.filter((m) => m.enabled).map((m) => m.key);
      const counts = async (id: string) => {
        const tasks = await listTasks(owner, orgId, id);
        return [tasks.filter((x) => !x.is_milestone).length, tasks.filter((x) => x.is_milestone).length];
      };
      const rollout = await make('phased_rollout');
      expect(await counts(rollout)).toEqual([22, 6]);
      expect(await on(rollout)).toEqual(expect.arrayContaining(['waves', 'cutover', 'build']));
      const waveId = await saveRecord(owner, { orgId, projectId: rollout }, 'wave', null, { name: 'Wave 1: UAE', go_live_date: '2027-10-01' });
      expect((await listRecords(owner, { orgId, projectId: rollout }, 'wave'))[0]).toMatchObject({ id: waveId, status: 'planned' });

      const support = await make('support_and_run');
      expect(await counts(support)).toEqual([17, 5]);
      const modules = await on(support);
      expect(modules).toContain('service_levels');
      for (const off of ['build', 'cutover', 'migration', 'scope', 'waves']) expect(modules).not.toContain(off);
      expect((await listGates(owner, orgId, support)).map((g) => g.name).slice(3)).toEqual(['Transition complete', 'Service go-live', 'Service review']);
      await saveRecord(owner, { orgId, projectId: support }, 'service_level', null, { measure: 'Priority 1 solved in 4 hours', period: '2027-07', target_value: '95', actual_value: '97.5', unit: '%' });
    });

    let caseId: string;

    it('records test results, and lets a tester update only the cases assigned to them', async () => {
      const tester = people.consultant;
      const scenarioId = await saveRecord(people.test_manager, scope(), 'scenario', null, { title: 'Order to cash', cycle: 'sit' });
      const base = { scenario_id: scenarioId, steps: 'Create a sales order\nDeliver\nBill', expected_result: 'Invoice posted' };
      caseId = await saveRecord(people.test_manager, scope(), 'test_case', null, { ...base, title: 'Standard order', tester_user_id: tester.userId, priority: 'high' });
      const other = await saveRecord(people.test_manager, scope(), 'test_case', null, { ...base, title: 'Return order' });
      expect(await find('test_case', caseId)).toMatchObject({ record_no: expect.stringMatching(/-TC-001$/), status: 'not_executed', execution_date: null });
      await expect(saveRecord(tester, scope(), 'test_case', null, { ...base, title: 'Mine' })).rejects.toBeInstanceOf(PermissionError);
      await expect(saveRecord(tester, scope(), 'test_case', other, { ...(await find('test_case', other)), status: 'passed' })).rejects.toBeInstanceOf(PermissionError);
      const mine = await find('test_case', caseId);
      await expect(saveRecord(tester, scope(), 'test_case', caseId, { ...mine, status: 'failed' })).rejects.toMatchObject({ key: 'error.defectRequired' });
      await saveRecord(tester, scope(), 'test_case', caseId, { ...mine, status: 'failed', defect_description: 'Billing fails with a tax error', actual_result: 'No invoice' });
      expect((await find('test_case', caseId)).execution_date).toBeTruthy();
      await expect(saveRecord(owner, scope(), 'scenario', null, { title: 'Bad cycle', cycle: 'smoke' })).rejects.toMatchObject({ key: 'error.fieldInvalid' });
    });

    it('raises a linked issue from a failed test case, once', async () => {
      await expect(testCaseToIssue(people.viewer, scope(), caseId)).rejects.toBeInstanceOf(PermissionError);
      const issueId = await testCaseToIssue(people.consultant, scope(), caseId);
      const issue = (await listRecords(owner, scope(), 'issue')).find((i) => i.id === issueId)!;
      expect(issue).toMatchObject({ title: 'Test defect: Standard order', severity: 'high', priority: 'high', status: 'open', reported_by_user_id: people.consultant.userId });
      expect(String(issue.description)).toContain('Billing fails with a tax error');
      expect((await find('test_case', caseId)).issue_id).toBe(issueId);
      await expect(testCaseToIssue(owner, scope(), caseId)).rejects.toMatchObject({ key: 'error.issueAlreadyRaised' });
      const passing = (await listRecords(owner, scope(), 'test_case')).find((c) => c.id !== caseId)!;
      await expect(testCaseToIssue(owner, scope(), passing.id)).rejects.toMatchObject({ key: 'error.caseNotFailed' });
    });

    it('generates the default cutover runbook into an empty plan only', async () => {
      await expect(generateRunbook(people.viewer, scope())).rejects.toBeInstanceOf(PermissionError);
      expect(await generateRunbook(pm(), scope())).toBe(15);
      const plan = await listRecords(owner, scope(), 'cutover');
      expect(plan.map((a) => a.sequence)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
      expect(plan[0]).toMatchObject({ planned_start: '2027-12-17T08:00', planned_end: '2027-12-17T10:00', predecessor_id: null, status: 'not_started' });
      expect(plan[1].predecessor_id).toBe(plan[0].id);
      expect(plan.filter((a) => a.is_checkpoint).map((a) => a.sequence)).toEqual([4, 12]);
      await expect(generateRunbook(pm(), scope())).rejects.toMatchObject({ key: 'error.runbookNotEmpty' });
    });

    it('runs a cutover rehearsal: times are stamped, a checkpoint needs a sign-off, loops are refused', async () => {
      const plan = await listRecords(owner, scope(), 'cutover');
      await saveRecord(pm(), scope(), 'cutover', plan[0].id, { ...plan[0], status: 'in_progress' });
      expect((await find('cutover', plan[0].id)).actual_start).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
      // The screen sends the person's own clock time; it is kept as sent.
      await saveRecord(pm(), scope(), 'cutover', plan[0].id, { ...(await find('cutover', plan[0].id)), status: 'completed', actual_end: '2027-12-17T13:00' });
      expect(await find('cutover', plan[0].id)).toMatchObject({ status: 'completed', actual_end: '2027-12-17T13:00' });

      const checkpoint = plan[3];
      await expect(saveRecord(pm(), scope(), 'cutover', checkpoint.id, { ...checkpoint, status: 'completed' })).rejects.toMatchObject({ key: 'error.signoffRequired' });
      await saveRecord(pm(), scope(), 'cutover', checkpoint.id, { ...checkpoint, status: 'completed', signoff_by_user_id: people.executive_sponsor.userId });
      expect((await find('cutover', checkpoint.id)).actual_end).toBeTruthy();

      await expect(saveRecord(pm(), scope(), 'cutover', plan[1].id, { ...plan[1], predecessor_id: plan[2].id })).rejects.toMatchObject({ key: 'error.dependencyLoop' });
      await expect(saveRecord(pm(), scope(), 'cutover', plan[1].id, { ...plan[1], predecessor_id: plan[1].id })).rejects.toMatchObject({ key: 'error.dependencySelf' });
      await expect(saveRecord(pm(), scope(), 'cutover', plan[1].id, { ...plan[1], planned_start: '2027-12-17 25:00' })).rejects.toMatchObject({ key: 'error.fieldInvalid' });
      await expect(saveRecord(pm(), scope(), 'cutover', plan[1].id, { ...plan[1], planned_end: '2027-12-17T09:00' })).rejects.toMatchObject({ key: 'error.endBeforeStart' });
      await expect(saveRecord(people.viewer, scope(), 'cutover', plan[1].id, { ...plan[1], status: 'delayed' })).rejects.toBeInstanceOf(PermissionError);
    });

    it('checks migration load counts and training numbers', async () => {
      const objectId = await saveRecord(pm(), scope(), 'migration_object', null, { name: 'Customer master', record_volume: '12000' });
      expect(await find('migration_object', objectId)).toMatchObject({ error_target_pct: '2.00', status: 'not_started' });
      const load = { object_id: objectId, cycle: 'mock_1', status: 'completed', extracted: '12000', loaded: '11700' };
      await expect(saveRecord(pm(), scope(), 'migration_load', null, { ...load, rejected: '400' })).rejects.toMatchObject({ key: 'error.loadCounts' });
      const loadId = await saveRecord(pm(), scope(), 'migration_load', null, { ...load, rejected: '300' });
      expect((await find('migration_load', loadId)).actual_date).toBeTruthy();
      const log = await pool().query(`SELECT entity_label FROM audit_log WHERE entity_type = 'migration_load' AND entity_id = $1`, [loadId]);
      expect(log.rows[0].entity_label).toContain('Customer master: mock_1');

      const courseId = await saveRecord(pm(), scope(), 'course', null, { name: 'Accounts payable for clerks', duration_hours: '3.5' });
      await expect(saveRecord(pm(), scope(), 'audience', null, { name: 'AP clerks', course_id: courseId, people_to_train: '40', trained: '41' })).rejects.toMatchObject({ key: 'error.trainedTooMany' });
      await saveRecord(pm(), scope(), 'audience', null, { name: 'AP clerks', course_id: courseId, people_to_train: '40', trained: '10' });
      const session = { course_id: courseId, session_start: '2027-10-05T09:30', capacity: '12' };
      await expect(saveRecord(pm(), scope(), 'session', null, { ...session, attended: '13' })).rejects.toMatchObject({ key: 'error.attendedTooMany' });
      const sessionId = await saveRecord(pm(), scope(), 'session', null, { ...session, attended: '11' });
      expect((await find('session', sessionId)).session_start).toBe('2027-10-05T09:30');
      await expect(saveRecord(people.test_manager, scope(), 'course', null, { name: 'No' })).rejects.toBeInstanceOf(PermissionError);
    });
  });

  describe('importing test cases and cutover activities', () => {
    const scope = () => ({ orgId, projectId });
    const pm = () => people.project_manager;
    const count = async (table: string) => Number((await pool().query(`SELECT count(*) AS n FROM ${table} WHERE project_id = $1`, [projectId])).rows[0].n);
    const testRow = (title: string, more: Record<string, unknown> = {}) => ({ cycle: 'uat', scenario: 'Record to report', title, steps: 'Post\nCheck', expected_result: 'Balances agree', priority: 'medium', ...more });

    it('imports test cases, creating the scenarios they name', async () => {
      const [cases, scenarios] = [await count('test_case'), await count('test_scenario')];
      const result = await importTestCases(people.test_manager, scope(), {
        source: 'uat-cases.xlsx',
        rows: [testRow('Period close'), testRow('Intercompany reconciliation', { priority: 'high', tester_user_id: people.consultant.userId }), testRow('Standard order 2', { cycle: 'sit', scenario: 'order to CASH' })],
      });
      // "Record to report" is new; "Order to cash" in SIT already exists and is reused.
      expect(result).toEqual({ created: 3, scenarios: 1 });
      expect([await count('test_case'), await count('test_scenario')]).toEqual([cases + 3, scenarios + 1]);
      const all = await listRecords(owner, scope(), 'test_case');
      const made = all.find((c) => c.title === 'Intercompany reconciliation')!;
      expect(made).toMatchObject({ status: 'not_executed', priority: 'high', tester_user_id: people.consultant.userId, record_no: expect.stringMatching(/-TC-\d+$/) });
      const existing = (await listRecords(owner, scope(), 'scenario')).find((s) => s.title === 'Order to cash')!;
      expect(all.find((c) => c.title === 'Standard order 2')!.scenario_id).toBe(existing.id);
      expect(Number((await pool().query(`SELECT count(*) AS n FROM audit_log WHERE details->>'import' = 'uat-cases.xlsx'`)).rows[0].n)).toBe(4);
    });

    it('saves no test case when one row is refused', async () => {
      const [cases, scenarios] = [await count('test_case'), await count('test_scenario')];
      const attempt = (bad: Record<string, unknown>) => importTestCases(owner, scope(), { source: 'bad.csv', rows: [testRow('Good one', { scenario: 'Brand new scenario' }), bad] });
      await expect(attempt(testRow('Period close'))).rejects.toMatchObject({ key: 'error.importRow', vars: { n: 2 } });
      await expect(attempt(testRow('No steps', { steps: '' }))).rejects.toMatchObject({ key: 'error.importRow' });
      await expect(attempt(testRow('Bad cycle', { cycle: 'smoke', scenario: 'Another' }))).rejects.toMatchObject({ key: 'error.importRow' });
      await expect(attempt(testRow('Foreign object', { build_object_id: '00000000-0000-4000-8000-000000000000' }))).rejects.toMatchObject({ key: 'error.importRow' });
      await expect(importTestCases(people.viewer, scope(), { source: 'x', rows: [testRow('Sneaky')] })).rejects.toBeInstanceOf(PermissionError);
      await expect(importTestCases(owner, scope(), { source: 'x', rows: [] })).rejects.toMatchObject({ key: 'error.importEmpty' });
      // The new scenario of the good row was rolled back with everything else.
      expect([await count('test_case'), await count('test_scenario')]).toEqual([cases, scenarios]);
    });

    it('imports cutover activities and links them by sequence number', async () => {
      const before = await count('cutover_activity');
      const activity = (sequence: number, more: Record<string, unknown> = {}) => ({
        sequence, title: `Imported step ${sequence}`, category: 'validation', planned_start: '2027-12-20T08:00', planned_end: '2027-12-20T10:00', ...more,
      });
      const result = await importCutover(pm(), scope(), {
        source: 'runbook.xlsx',
        // 102 follows 101 (in the file, listed later); 101 follows 15 (already in the runbook).
        rows: [activity(102, { predecessor_sequence: 101, is_checkpoint: true }), activity(101, { predecessor_sequence: 15, owner_user_id: pm().userId })],
      });
      expect(result).toEqual({ created: 2 });
      expect(await count('cutover_activity')).toBe(before + 2);
      const plan = await listRecords(owner, scope(), 'cutover');
      const at = (n: number) => plan.find((a) => a.sequence === n)!;
      expect(at(101)).toMatchObject({ predecessor_id: at(15).id, owner_user_id: pm().userId, status: 'not_started', record_no: expect.stringMatching(/-CUT-\d+$/) });
      expect(at(102)).toMatchObject({ predecessor_id: at(101).id, is_checkpoint: true, planned_start: '2027-12-20T08:00' });

      const attempt = (...rows: Record<string, unknown>[]) => importCutover(pm(), scope(), { source: 'bad.csv', rows });
      await expect(attempt(activity(201), activity(202, { predecessor_sequence: 999 }))).rejects.toMatchObject({ key: 'error.importRow', vars: { n: 2 } });
      await expect(attempt(activity(201, { predecessor_sequence: 202 }), activity(202, { predecessor_sequence: 201 }))).rejects.toMatchObject({ key: 'error.importRow' });
      await expect(attempt(activity(201), activity(201))).rejects.toMatchObject({ key: 'error.importRow' });
      await expect(attempt(activity(201, { planned_end: '2027-12-20T07:00' }))).rejects.toMatchObject({ key: 'error.importRow' });
      await expect(attempt(activity(201, { category: 'party' }))).rejects.toMatchObject({ key: 'error.importRow' });
      await expect(importCutover(people.viewer, scope(), { source: 'x', rows: [activity(201)] })).rejects.toBeInstanceOf(PermissionError);
      expect(await count('cutover_activity')).toBe(before + 2);
    });
  });

  describe('money and people', () => {
    const scope = () => ({ orgId, projectId });
    const pm = () => people.project_manager;
    const find = async (register: string, id: string) => (await listRecords(owner, scope(), register)).find((x) => x.id === id)!;
    // The forecast is worked out as if today were mid-June 2027, half way through the project.
    const forecast = () => loadForecast(pool(), projectId, '2027-06-15');
    let anna: string;
    let sam: Actor;

    it('keeps the budget, costs and contracts from roles that cannot see the budget', async () => {
      const found = await pool().query(`SELECT id FROM app_user WHERE email = 'sam.stakeholder@example.test'`);
      sam = { userId: found.rows[0].id, name: 'Sam Stakeholder', email: 'sam.stakeholder@example.test' };
      for (const register of ['budget_line', 'cost', 'contract', 'payment']) {
        await expect(listRecords(sam, scope(), register)).rejects.toBeInstanceOf(PermissionError);
        expect(await listRecords(people.viewer, scope(), register)).toEqual([]);
      }
      await expect(getForecast(sam, scope())).rejects.toBeInstanceOf(PermissionError);
      await expect(saveRecord(people.viewer, scope(), 'cost', null, { description: 'x', category: 'testing', amount: '1', cost_date: '2027-03-01' })).rejects.toBeInstanceOf(PermissionError);
    });

    it('starts from the project budget plus approved change, with no budget rating while nothing is spent', async () => {
      const f = await forecast();
      expect([f.bac, f.bacSource, f.approvedChange, f.eac]).toEqual([2_550_000, 'project', 50_000, 0]);
      expect((await getProject(owner, orgId, projectId)).budgetHealth).toBeNull();
    });

    it('checks what a person costs, and hides the rates from roles that cannot see the budget', async () => {
      const base = { name: 'Anna Lee', role_title: 'Finance lead' };
      await expect(saveRecord(pm(), scope(), 'resource', null, { ...base, kind: 'payroll' })).rejects.toMatchObject({ key: 'error.payrollCostRequired' });
      await expect(saveRecord(pm(), scope(), 'resource', null, { ...base, kind: 'contractor' })).rejects.toMatchObject({ key: 'error.dayRateRequired' });
      anna = await saveRecord(pm(), scope(), 'resource', null, { ...base, kind: 'payroll', annual_cost: '120000', cost_category: 'internal_staff', planned_days: '5' });
      expect(await find('resource', anna)).toMatchObject({ record_no: expect.stringMatching(/-RES-001$/), fte_pct: 100, planned_days: null, annual_cost: '120000.00' });
      const seen = (await listRecords(sam, scope(), 'resource'))[0];
      expect([seen.name, seen.annual_cost, seen.day_rate]).toEqual(['Anna Lee', null, null]);
    });

    it('fills the allocation grid one cell at a time', async () => {
      for (const [month, value] of [['2027-04', 50], ['2027-05', 100], ['2027-06', 100], ['2027-07', 30]] as const) await setAllocation(pm(), scope(), anna, month, value);
      await setAllocation(pm(), scope(), anna, '2027-07', 0);
      expect((await listAllocations(people.viewer, scope())).map((a) => [a.month, a.value]).sort()).toEqual([['2027-04', 50], ['2027-05', 100], ['2027-06', 100]]);
      await expect(setAllocation(pm(), scope(), anna, '2027-08', 250)).rejects.toMatchObject({ key: 'error.allocationInvalid' });
      await expect(setAllocation(pm(), scope(), anna, '2027-13', 50)).rejects.toBeInstanceOf(ValidationError);
      await expect(setAllocation(people.viewer, scope(), anna, '2027-08', 50)).rejects.toBeInstanceOf(PermissionError);
      await expect(setAllocation(pm(), scope(), '00000000-0000-4000-8000-000000000000', '2027-08', 50)).rejects.toBeInstanceOf(NotFoundError);
      const f = await forecast();
      expect([f.actual, f.eac]).toEqual([15_000, 25_000]); // April 5,000 + May 10,000; then June 10,000
    });

    it('lets a booked payroll cost replace the planned month, and counts a contract through its milestones', async () => {
      const cost = { description: 'May payroll', category: 'internal_staff', amount: '9200', cost_date: '2027-05-28', booked_as: 'payroll' };
      const contractId = await saveRecord(pm(), scope(), 'contract', null, { vendor: 'Blue Partner', contract_value: '100000', status: 'active', budget_category: 'system_integrator_services' });
      // Booked against payroll, so it cannot also be an invoice for the contract.
      const costId = await saveRecord(pm(), scope(), 'cost', null, { ...cost, contract_id: contractId });
      expect(await find('cost', costId)).toMatchObject({ record_no: expect.stringMatching(/-COST-001$/), contract_id: null, budgeted: true });
      expect((await forecast()).actual).toBe(14_200); // April 5,000 + the booked 9,200

      const pay = (name: string, amount: string, due_date: string, status: string) => saveRecord(pm(), scope(), 'payment', null, { name, amount, due_date, status, contract_id: contractId });
      const paid = await pay('Design sign-off', '30000', '2027-02-28', 'paid');
      await pay('Go-live', '50000', '2027-09-30', 'planned');
      expect((await find('payment', paid)).paid_on).toBeTruthy();
      await saveRecord(pm(), scope(), 'payment', paid, { ...(await find('payment', paid)), paid_on: '2027-03-10' });
      // An invoice linked to the contract is not counted a second time.
      await saveRecord(pm(), scope(), 'cost', null, { description: 'Blue Partner invoice 1', category: 'system_integrator_services', amount: '30000', cost_date: '2027-03-10', contract_id: contractId });
      const f = await forecast();
      expect([f.actual, f.eac]).toEqual([44_200, 104_200]); // 14,200 + 30,000 paid; then June 10,000 + 50,000 due
      expect(f.health).toBe('green');
    });

    it('turns the project red when the forecast is more than 5% over its budget lines', async () => {
      await saveRecord(pm(), scope(), 'budget_line', null, { description: 'Integrator', category: 'system_integrator_services', planned_amount: '40000' });
      const f = await forecast();
      expect([f.bac, f.bacSource]).toEqual([90_000, 'lines']); // 40,000 + approved change of 50,000
      expect(f.categories.find((c) => c.category === 'system_integrator_services')).toMatchObject({ planned: 40_000, actual: 30_000, forecast: 80_000, variance: -40_000 });
      const view = await getProject(owner, orgId, projectId);
      expect([view.budgetHealth, view.health]).toEqual(['red', 'red']);
      expect((await listProjects(owner, orgId)).find((p) => p.id === projectId)!.health).toBe('red');
    });
  });

  describe('editing gate criteria', () => {
    const scope = () => ({ orgId, projectId });
    const pm = () => people.project_manager;
    const gateAt = async (i: number) => (await listGates(owner, orgId, projectId))[i];
    const texts = async (i: number) => (await gateAt(i)).criteria.map((c) => c.text);

    it('adds, rewords, reorders and removes criteria on a gate that has not passed', async () => {
      const gate = (await listGates(owner, orgId, projectId)).find((g) => !['passed', 'conditionally_passed'].includes(g.status))!;
      const index = (await listGates(owner, orgId, projectId)).findIndex((g) => g.id === gate.id);
      const before = gate.criteria.length;
      const draft = { text: '  Interface monitoring is handed to operations  ', category: 'process', mandatory: false };
      await expect(saveCriterion(people.test_manager, scope(), gate.id, null, draft)).rejects.toBeInstanceOf(PermissionError);
      await expect(saveCriterion(pm(), scope(), gate.id, null, { ...draft, text: '  ' })).rejects.toMatchObject({ key: 'error.fieldRequired' });
      await expect(saveCriterion(pm(), scope(), gate.id, null, { ...draft, category: 'whatever' })).rejects.toMatchObject({ key: 'error.valueInvalid' });
      const id = await saveCriterion(pm(), scope(), gate.id, null, draft);
      let now = await gateAt(index);
      expect(now.criteria).toHaveLength(before + 1);
      expect(now.criteria.at(-1)).toMatchObject({ id, text: 'Interface monitoring is handed to operations', category: 'process', mandatory: false, status: 'not_started' });

      // Rewording keeps the status that was already recorded.
      await updateCriterion(owner, scope(), id, { status: 'met' });
      await saveCriterion(pm(), scope(), gate.id, id, { text: 'Interface monitoring is with operations', category: 'technical', mandatory: true });
      now = await gateAt(index);
      expect(now.criteria.at(-1)).toMatchObject({ text: 'Interface monitoring is with operations', category: 'technical', mandatory: true, status: 'met' });
      const log = await pool().query(`SELECT details FROM audit_log WHERE entity_type = 'gate_criterion' AND entity_id = $1 AND action = 'updated' AND details ? 'changed'`, [id]);
      expect(log.rows[0].details.changed).toEqual(['text', 'category', 'mandatory']);

      await moveCriterion(pm(), scope(), id, 'up');
      expect((await texts(index)).at(-2)).toBe('Interface monitoring is with operations');
      await moveCriterion(pm(), scope(), id, 'down');
      await moveCriterion(pm(), scope(), id, 'down'); // already last: nothing happens
      expect((await texts(index)).at(-1)).toBe('Interface monitoring is with operations');
      await expect(moveCriterion(people.viewer, scope(), id, 'up')).rejects.toBeInstanceOf(PermissionError);

      await expect(deleteCriterion(people.test_manager, scope(), id)).rejects.toBeInstanceOf(PermissionError);
      await deleteCriterion(pm(), scope(), id);
      expect((await gateAt(index)).criteria).toHaveLength(before);
      // A criterion of another project cannot be reached through this one.
      const foreign = await pool().query('SELECT c.id FROM gate_criterion c JOIN quality_gate g ON g.id = c.gate_id WHERE g.project_id <> $1 LIMIT 1', [projectId]);
      await expect(deleteCriterion(owner, scope(), foreign.rows[0].id)).rejects.toBeInstanceOf(NotFoundError);
    });

    it('lets the gate status follow the list: a new criterion reopens a gate that was ready', async () => {
      const gates = await listGates(owner, orgId, projectId);
      const gate = gates.find((g) => !['passed', 'conditionally_passed', 'failed'].includes(g.status))!;
      // A gate is ready for review only when every criterion is met or waived.
      for (const c of gate.criteria) await updateCriterion(owner, scope(), c.id, { status: 'met' });
      const find = async () => (await listGates(owner, orgId, projectId)).find((g) => g.id === gate.id)!;
      expect((await find()).status).toBe('ready_for_review');
      const id = await saveCriterion(pm(), scope(), gate.id, null, { text: 'Fallback plan is tested', category: 'condition', mandatory: true });
      expect((await find()).status).toBe('in_progress');
      await deleteCriterion(pm(), scope(), id);
      expect((await find()).status).toBe('ready_for_review');
    });

    it('locks the criteria of a gate that has passed', async () => {
      const passed = (await listGates(owner, orgId, projectId)).find((g) => g.status === 'passed' || g.status === 'conditionally_passed')!;
      const c = passed.criteria[0];
      const locked = { key: 'error.gatePassed' };
      await expect(saveCriterion(owner, scope(), passed.id, null, { text: 'Late addition', category: 'process', mandatory: false })).rejects.toMatchObject(locked);
      await expect(saveCriterion(owner, scope(), passed.id, c.id, { text: 'Reworded', category: c.category, mandatory: c.mandatory })).rejects.toMatchObject(locked);
      await expect(deleteCriterion(owner, scope(), c.id)).rejects.toMatchObject(locked);
      await expect(moveCriterion(owner, scope(), c.id, 'down')).rejects.toMatchObject(locked);
      await expect(updateCriterion(owner, scope(), c.id, { status: 'not_met' })).rejects.toMatchObject(locked);
    });
  });

  describe('reporting and portfolio', () => {
    const scope = () => ({ orgId, projectId });
    const pm = () => people.project_manager;
    const period = { reportType: 'weekly', periodStart: '2027-06-07', periodEnd: '2027-06-13' };
    let reportId: string;

    it('generates a draft report that only report writers can see', async () => {
      await expect(generateReport(people.viewer, scope(), period)).rejects.toBeInstanceOf(PermissionError);
      await expect(generateReport(pm(), scope(), { ...period, periodEnd: '2027-06-01' })).rejects.toMatchObject({ key: 'error.endBeforeStart' });
      reportId = await generateReport(pm(), scope(), period);
      const report = (await listReports(pm(), scope()))[0];
      expect(report).toMatchObject({ id: reportId, status: 'draft', record_no: expect.stringMatching(/-SR-001$/) });
      expect(report.snapshot.project.name).toBe('S/4HANA Finance Rollout');
      expect(report.snapshot.health.overall).toBe('red');
      expect(report.snapshot.budget).toMatchObject({ bac: 90_000 });
      expect(report.snapshot.risks.length).toBeGreaterThan(0);
      expect(await listReports(people.viewer, scope())).toEqual([]);
    });

    it('lets the writer edit and refresh a draft', async () => {
      await updateReport(pm(), scope(), reportId, { commentary: 'Integration testing is two weeks behind.', achievements: 'Mock load 1 reconciled.' });
      const before = (await listReports(pm(), scope()))[0];
      expect(before.commentary).toBe('Integration testing is two weeks behind.');
      await saveRecord(owner, scope(), 'risk', null, { title: 'Key user leaves during UAT', probability: '4', impact: '4' });
      await updateReport(pm(), scope(), reportId, { refresh: true });
      const after = (await listReports(pm(), scope()))[0];
      expect(after.snapshot.risks[0]).toMatchObject({ title: 'Key user leaves during UAT', score: 16, level: 'critical' });
      expect(after.commentary).toBe('Integration testing is two weeks behind.');
    });

    it('freezes a final report: it does not change when the project does', async () => {
      await expect(finalizeReport(people.test_manager, scope(), reportId)).rejects.toBeInstanceOf(PermissionError);
      await finalizeReport(pm(), scope(), reportId);
      const frozen = (await listReports(owner, scope()))[0];
      expect(frozen).toMatchObject({ status: 'final', finalized_by_name: 'Person project_manager' });

      // The project moves on: a new top risk, more budget, a renamed project.
      await saveRecord(owner, scope(), 'risk', null, { title: 'Data centre move clashes with cutover', probability: '4', impact: '4' });
      await saveRecord(owner, scope(), 'budget_line', null, { description: 'Extra funding', category: 'contingency', planned_amount: '500000' });
      const view = await getProject(owner, orgId, projectId);
      await updateProject(owner, scope(), { name: 'Renamed Programme', startDate: view.project.start_date, endDate: view.project.end_date });

      const later = (await listReports(owner, scope()))[0];
      expect(later.snapshot).toEqual(frozen.snapshot);
      expect(later.snapshot.project.name).toBe('S/4HANA Finance Rollout');
      expect(later.snapshot.budget).toMatchObject({ bac: 90_000 });

      for (const change of [() => updateReport(owner, scope(), reportId, { commentary: 'Rewritten' }), () => updateReport(owner, scope(), reportId, { refresh: true }), () => finalizeReport(owner, scope(), reportId), () => deleteReport(owner, scope(), reportId)]) {
        await expect(change()).rejects.toMatchObject({ key: 'error.reportFinal' });
      }
      // Readers now see it; one who may not see the budget gets it without the money.
      expect(await listReports(people.viewer, scope())).toHaveLength(1);
      const sam: Actor = { userId: (await pool().query(`SELECT id FROM app_user WHERE email = 'sam.stakeholder@example.test'`)).rows[0].id, name: 'Sam', email: 'sam.stakeholder@example.test' };
      expect((await listReports(sam, scope()))[0].snapshot.budget).toBeNull();
      // A draft can still be deleted.
      const draft = await generateReport(pm(), scope(), period);
      await deleteReport(pm(), scope(), draft);
      expect(await listReports(owner, scope())).toHaveLength(1);
    });

    it('adds the portfolio up in the reporting currency and names projects without a rate', async () => {
      const aed = await createProject(owner, orgId, { name: 'Gulf rollout', projectType: 'custom', startDate: '2027-01-01', endDate: '2027-12-31', budget: 2_000_000, currency: 'AED' });
      await saveRecord(owner, { orgId, projectId: aed }, 'cost', null, { description: 'Licences', category: 'software_subscriptions', amount: '100000', cost_date: '2027-02-01' });
      let p = await getPortfolio(owner, orgId, '2027-06-15');
      expect(p.totals.missingRate).toEqual(['Gulf rollout']);
      const usd = p.rows.filter((r) => r.currency === 'USD');
      expect(p.totals.bac).toBe(usd.reduce((n, r) => n + r.money!.bac, 0));

      await expect(setRate(people.project_manager, orgId, { currency: 'AED', rate: 0.2723, asOf: '2027-06-01' })).rejects.toBeInstanceOf(PermissionError);
      await expect(setRate(owner, orgId, { currency: 'USD', rate: 1, asOf: '2027-06-01' })).rejects.toMatchObject({ key: 'error.rateForReporting' });
      await setRate(owner, orgId, { currency: 'aed', rate: 0.2723, asOf: '2027-06-01' });
      p = await getPortfolio(owner, orgId, '2027-06-15');
      expect(p.totals.missingRate).toEqual([]);
      const gulf = p.rows.find((r) => r.name === 'Gulf rollout')!;
      expect(gulf.money).toMatchObject({ bac: 2_000_000, actual: 100_000 });
      // The totals are exactly the project figures, each converted at its rate.
      const sum = (key: 'bac' | 'actual') => Math.round(p.rows.reduce((n, r) => n + r.money![key] * (r.currency === 'AED' ? 0.2723 : 1), 0) * 100) / 100;
      expect([p.totals.bac, p.totals.actual]).toEqual([sum('bac'), sum('actual')]);
      expect(p.totals.counted).toBe(p.rows.length);

      const main = p.rows.find((r) => r.id === projectId)!;
      // The extra funding from the last test brought the project back inside its budget.
      expect(main).toMatchObject({ health: 'green', lastReport: '2027-06-13' });
      expect(main.quality).toMatchObject({ gatesTotal: 6, passRate: 0, defects: 1, readiness: 25 });
      expect(main.raid.critical).toBeGreaterThanOrEqual(2);

      // Someone who cannot see budgets gets the projects without the money, and no totals.
      const viewerSees = await getPortfolio(people.executive_sponsor, orgId, '2027-06-15');
      expect(viewerSees.rows.length).toBe(p.rows.length);
    });
  });

  it('builds dashboards from templates, keeps private ones private, and hides data a role may not see', async () => {
    const scope = { orgId, projectId };
    await expect(createDashboard(people.viewer, scope, { name: 'Shared', template: 'raid', visibility: 'main' })).rejects.toBeInstanceOf(PermissionError);
    const mine = await createDashboard(people.viewer, scope, { name: 'My view', template: 'budget', visibility: 'private' });
    const main = await createDashboard(owner, scope, { name: 'Steering', template: 'raid', visibility: 'main' });
    expect((await listDashboards(owner, scope)).map((d) => d.name)).toEqual(['Steering']);
    expect((await listDashboards(people.viewer, scope)).map((d) => d.name)).toEqual(['Steering', 'My view']);
    await expect(getDashboard(owner, scope, mine)).rejects.toBeInstanceOf(NotFoundError);

    const data = await getDashboard(owner, scope, main);
    expect(data.widgets).toHaveLength(7);
    const openRisks = await pool().query(`SELECT count(*) AS n FROM risk WHERE project_id = $1 AND status IN ('open', 'mitigating', 'escalated')`, [projectId]);
    expect(data.widgets[0]).toMatchObject({ widget: { title: 'Open risks' }, data: { kind: 'numbers', value: Number(openRisks.rows[0].n) } });
    const chart = data.widgets.find((w) => w.data.kind === 'chart')!.data as { bars: { value: number }[] };
    expect(chart.bars.reduce((n, b) => n + b.value, 0)).toBe(Number(openRisks.rows[0].n));

    await expect(addWidget(people.viewer, scope, main, { title: 'Sneak', type: 'numbers', source: 'risk' })).rejects.toBeInstanceOf(PermissionError);
    await expect(addWidget(owner, scope, main, { title: 'Bad', type: 'numbers', source: 'app_user' })).rejects.toBeInstanceOf(ValidationError);
    await addWidget(people.viewer, scope, mine, { title: 'Tasks', type: 'battery', source: 'task' });
    const own = await getDashboard(people.viewer, scope, mine);
    expect(own.canChange).toBe(true);
    expect(own.widgets.at(-1)!.data).toMatchObject({ kind: 'battery', total: 450 });
    await removeWidget(people.viewer, scope, mine, own.widgets[0].widget.id);
    expect((await getDashboard(people.viewer, scope, mine)).widgets).toHaveLength(own.widgets.length - 1);

    // A budget dashboard shared with the project shows no money to a role that may not see the budget.
    const money = await createDashboard(owner, scope, { name: 'Money', template: 'budget', visibility: 'main' });
    const sam: Actor = { userId: (await pool().query(`SELECT id FROM app_user WHERE email = 'sam.stakeholder@example.test'`)).rows[0].id, name: 'Sam', email: 'sam.stakeholder@example.test' };
    expect((await getDashboard(sam, scope, money)).widgets.every((w) => w.data.kind === 'unavailable')).toBe(true);
    expect((await getDashboard(owner, scope, money)).widgets[1].data).toMatchObject({ kind: 'numbers', value: 39_200 });
  });

  describe('agents', () => {
    const scope = () => ({ orgId, projectId });
    const pm = () => people.project_manager;
    const notes = 'Steering 14 June. The integration partner may lose two developers in July. Payroll interface failed in QA again. Anna to confirm the cutover window. We decided to keep the standard credit check.';
    // A stand-in for Claude: it returns a fixed answer, so no test ever calls the API.
    const raidAnswer = {
      risks: [{ title: 'Integration partner may lose developers', category: 'resource', probability: 3, impact: 3, mitigation: '', quote: 'may lose two developers in July' }],
      issues: [{ title: 'Payroll interface failed in QA', description: 'Failed again in QA.', severity: 'high', quote: 'Payroll interface failed in QA again' }],
      actions: [{ description: 'Confirm the cutover window', due_date: '', quote: 'Anna to confirm the cutover window' }],
      decisions: [{ title: 'Keep the standard credit check', description: 'No custom credit logic.', category: 'process_design', quote: 'We decided to keep the standard credit check' }],
    };
    let asked = 0;
    const count = (table: string) => pool().query(`SELECT count(*) AS n FROM ${table} WHERE project_id = $1`, [projectId]).then((r) => Number(r.rows[0].n));

    it('stays off until an administrator switches AI on and the server has credentials', async () => {
      setModelForTests(async ({ schema }) => { asked += 1; return schema.parse(raidAnswer); });
      delete process.env.ANTHROPIC_API_KEY;
      delete process.env.ANTHROPIC_AUTH_TOKEN;
      await expect(runRaidAgent(pm(), scope(), notes)).rejects.toMatchObject({ key: 'error.aiOff' });
      await updateOrg(owner, orgId, { name: 'Test Works', aiEnabled: true });
      await expect(runRaidAgent(pm(), scope(), notes)).rejects.toMatchObject({ key: 'error.aiNotConfigured' });
      process.env.ANTHROPIC_API_KEY = 'test-placeholder-not-a-real-key';
      await expect(runRaidAgent(people.viewer, scope(), notes)).rejects.toBeInstanceOf(PermissionError);
      await expect(runRaidAgent(pm(), scope(), 'too short')).rejects.toMatchObject({ key: 'error.notesTooShort' });
      expect(asked).toBe(0);
    });

    it('proposes records without writing any, and leaves out what is already recorded', async () => {
      const before = { risk: await count('risk'), issue: await count('issue'), action: await count('action_item'), decision: await count('decision') };
      // The decision already exists (from the approvals tests), so it must not be proposed again.
      await saveRecord(owner, scope(), 'decision', null, { title: 'Keep the STANDARD credit check!', description: 'x', category: 'process_design' });
      const result = await runRaidAgent(pm(), scope(), notes);
      expect(result).toMatchObject({ proposed: 3, skipped: 1 });
      expect(asked).toBe(1);
      expect({ risk: await count('risk'), issue: await count('issue'), action: await count('action_item') }).toEqual({ risk: before.risk, issue: before.issue, action: before.action });
      const inbox = await listProposals(people.viewer, scope());
      expect(inbox.map((p) => p.register_key).sort()).toEqual(['action', 'issue', 'risk']);
      expect(inbox.find((p) => p.register_key === 'risk')).toMatchObject({ agent: 'raid', source_quote: 'may lose two developers in July', field_values: { probability: 3, impact: 3 } });
      // Running it again proposes nothing new: the first proposals are still waiting.
      expect(await runRaidAgent(pm(), scope(), notes)).toMatchObject({ proposed: 0, skipped: 4 });
    });

    it('saves an accepted proposal through the same permission check as a record typed by hand', async () => {
      const inbox = await listProposals(owner, scope());
      const risk = inbox.find((p) => p.register_key === 'risk')!;
      const action = inbox.find((p) => p.register_key === 'action')!;
      const issue = inbox.find((p) => p.register_key === 'issue')!;
      const risksBefore = await count('risk');
      // A viewer cannot create risks by hand, so cannot accept one either. Nothing is saved.
      await expect(acceptProposal(people.viewer, scope(), risk.id)).rejects.toBeInstanceOf(PermissionError);
      await expect(rejectProposal(people.viewer, scope(), risk.id)).rejects.toBeInstanceOf(PermissionError);
      expect(await count('risk')).toBe(risksBefore);
      expect((await listProposals(owner, scope())).some((p) => p.id === risk.id)).toBe(true);

      const riskId = await acceptProposal(pm(), scope(), risk.id);
      const saved = (await listRecords(owner, scope(), 'risk')).find((r) => r.id === riskId)!;
      expect(saved).toMatchObject({ title: 'Integration partner may lose developers', category: 'resource', probability: 3, status: 'open', created_by: pm().userId });
      expect(saved.record_no).toMatch(/-RISK-\d+$/);
      const log = await pool().query(`SELECT details FROM audit_log WHERE entity_id = $1 AND details->>'proposedBy' IS NOT NULL`, [riskId]);
      expect(log.rows[0].details).toMatchObject({ proposedBy: 'raid agent', edited: false });
      // Accepting twice is not possible.
      await expect(acceptProposal(pm(), scope(), risk.id)).rejects.toBeInstanceOf(NotFoundError);

      // An edited proposal still passes the register's own checks.
      await expect(acceptProposal(pm(), scope(), action.id, { due_date: 'soon' })).rejects.toMatchObject({ key: 'error.fieldInvalid' });
      const actionId = await acceptProposal(pm(), scope(), action.id, { due_date: '2027-07-01', priority: 'high' });
      expect((await listRecords(owner, scope(), 'action')).find((a) => a.id === actionId)).toMatchObject({ due_date: '2027-07-01', priority: 'high', assignee_user_id: pm().userId });

      await rejectProposal(pm(), scope(), issue.id, 'Already fixed');
      expect(await listProposals(owner, scope())).toEqual([]);
      expect((await listRecords(owner, scope(), 'issue')).some((i) => i.title === 'Payroll interface failed in QA')).toBe(false);
    });

    it('writes a health opinion and a report draft that change nothing until a person uses the draft', async () => {
      setModelForTests(async ({ schema, user }) => {
        const answer = user.startsWith('Period')
          ? { commentary: 'Testing is behind.', achievements: 'Mock load 1 done.', planned_next: 'Start UAT.', decisions_needed: 'Approve the new go-live date.' }
          : { rating: 'amber', summary: 'Two critical risks are open.', concerns: ['Critical risks'], warnings: [], next_steps: ['Assign owners'] };
        return schema.parse(answer);
      });
      const healthBefore = (await getProject(owner, orgId, projectId)).health;
      await runHealthAgent(pm(), scope());
      expect((await getProject(owner, orgId, projectId)).health).toBe(healthBefore);
      expect((await listRuns(owner, scope()))[0]).toMatchObject({ agent: 'health', result: { rating: 'amber' } });

      const final = (await listReports(owner, scope()))[0];
      await expect(runReportAgent(pm(), scope(), final.id)).rejects.toMatchObject({ key: 'error.reportFinal' });
      const draftId = await generateReport(pm(), scope(), { reportType: 'weekly', periodStart: '2027-06-14', periodEnd: '2027-06-20' });
      const runId = await runReportAgent(pm(), scope(), draftId);
      expect((await listReports(pm(), scope())).find((r) => r.id === draftId)!.commentary).toBeNull();
      await expect(useReportDraft(people.viewer, scope(), runId)).rejects.toBeInstanceOf(PermissionError);
      await useReportDraft(pm(), scope(), runId);
      expect((await listReports(pm(), scope())).find((r) => r.id === draftId)).toMatchObject({ commentary: 'Testing is behind.', decisions_needed: 'Approve the new go-live date.', status: 'draft' });
      setModelForTests(null);
    });
  });

  it('creates a sample programme with something in every module', async () => {
    await expect(createSampleProject(people.viewer, orgId)).rejects.toBeInstanceOf(PermissionError);
    const id = await createSampleProject(owner, orgId);
    const sample = { orgId, projectId: id };
    const view = await getProject(owner, orgId, id);
    expect(view.phases[view.currentPhaseIndex].name).toBe('Realize');
    const off = ['conversion_run', 'simplification_item', 'custom_code_item', 'wave', 'service_level'];
    for (const key of Object.keys(REGISTERS).filter((k) => !off.includes(k))) {
      expect((await listRecords(owner, sample, key)).length, key).toBeGreaterThan(0);
    }
    const f = await loadForecast(pool(), id);
    expect(f.bac).toBe(4_320_000); // 4,200,000 in budget lines plus the approved change of 120,000
    expect(f.actual).toBeGreaterThan(0);
    expect(await listReports(owner, sample)).toHaveLength(1);
    expect(await listDashboards(owner, sample)).toHaveLength(1);
    expect((await listAllocations(owner, sample)).length).toBe(16);
  });

  describe('project export and import', () => {
    let file: ProjectFile;
    let sourceId: string;
    let targetOrg: string;
    const tableCount = async (table: string, id: string) => Number((await pool().query(`SELECT count(*) AS n FROM ${table} WHERE project_id = $1`, [id])).rows[0].n);

    it('exports a project to one file, for people who manage it and may see its money', async () => {
      sourceId = (await listProjects(owner, orgId)).find((p) => p.name.includes('(sample)'))!.id;
      // Someone who is not on the project cannot see it at all; a member who only reads cannot export it.
      await expect(exportProject(people.viewer, { orgId, projectId: sourceId })).rejects.toBeInstanceOf(NotFoundError);
      await setProjectMember(owner, { orgId, projectId: sourceId }, people.viewer.userId, ['viewer']);
      await expect(exportProject(people.viewer, { orgId, projectId: sourceId })).rejects.toBeInstanceOf(PermissionError);
      file = JSON.parse(JSON.stringify(await exportProject(owner, { orgId, projectId: sourceId })));
      expect(file).toMatchObject({ format: 'tuffy-project', version: 1, shortCode: 'TW' });
      expect(Object.keys(file.tables)).toEqual(expect.arrayContaining(['task', 'risk', 'quality_gate', 'gate_criterion', 'resource_month', 'status_report', 'cost_entry', 'id_sequence']));
      for (const left of ['audit_log', 'agent_run', 'project_member', 'document_version', 'app_user', 'session']) expect(file.tables[left]).toBeUndefined();
      // People are named so they can be matched, but nothing secret about them is in the file.
      expect(Object.values(file.people)[0]).toEqual({ name: 'Olive Owner', email: 'olive@example.test' });
      expect(JSON.stringify(file)).not.toContain('password');
    });

    it('imports the file into another organisation as a new project with the same content', async () => {
      targetOrg = await createOrg(owner, { name: 'Second Company', shortCode: 'SC' });
      await expect(importProject(people.viewer, targetOrg, file)).rejects.toBeInstanceOf(NotFoundError);
      const result = await importProject(owner, targetOrg, file);
      const id = result.projectId;
      expect(id).not.toBe(sourceId);
      // Every table arrives whole.
      for (const table of Object.keys(file.tables).filter((t) => !['gate_criterion', 'resource_month'].includes(t))) {
        expect(await tableCount(table, id), table).toBe(await tableCount(table, sourceId) - (table === 'dashboard' ? 0 : 0));
      }
      const view = await getProject(owner, targetOrg, id);
      const source = await getProject(owner, orgId, sourceId);
      expect(view.project).toMatchObject({ name: source.project.name, budget: source.project.budget, start_date: source.project.start_date });
      expect(view.phases[view.currentPhaseIndex].name).toBe('Realize');
      expect((await listGates(owner, targetOrg, id)).map((g) => [g.code, g.status, g.criteria.length])).toEqual(
        (await listGates(owner, orgId, sourceId)).map((g) => [g.code, g.status, g.criteria.length]),
      );
      // The money adds up the same, which means costs, people, months, contracts and change requests all arrived linked.
      const [a, b] = [await loadForecast(pool(), sourceId, '2027-06-15'), await loadForecast(pool(), id, '2027-06-15')];
      expect([b.bac, b.actual, b.eac, b.categories]).toEqual([a.bac, a.actual, a.eac, a.categories]);

      const target = { orgId: targetOrg, projectId: id };
      // Links between records follow the new ids.
      const cases = await listRecords(owner, target, 'test_case');
      const raised = cases.find((c) => c.issue_id)!;
      expect((await listRecords(owner, target, 'issue')).some((i) => i.id === raised.issue_id)).toBe(true);
      const cutover = await listRecords(owner, target, 'cutover');
      expect(cutover[1].predecessor_id).toBe(cutover[0].id);
      expect((await listRecords(owner, target, 'dependency')).length).toBe(3);
      // Record numbers take the new organisation's short code, and numbering carries on.
      expect((await listRecords(owner, target, 'risk')).every((r) => String(r.record_no).startsWith('SC-RISK-'))).toBe(true);
      const next = await saveRecord(owner, target, 'risk', null, { title: 'Raised after the move' });
      expect((await listRecords(owner, target, 'risk')).find((r) => r.id === next)!.record_no).toBe('SC-RISK-004');
      // Documents arrive without their files; the importer runs the new project.
      expect((await listRecords(owner, target, 'document')).every((d) => d.version === 0)).toBe(true);
      expect(view.access.roles).toContain('admin');
      expect(await count('SELECT count(*) AS n FROM project_member WHERE project_id = $1 AND user_id = $2', [id, owner.userId])).toBe(1);
      // Nothing in the new project points back at the old one.
      expect(await count(`SELECT count(*) AS n FROM task t WHERE t.project_id = $1 AND t.phase_id IN (SELECT id FROM phase WHERE project_id = $2)`, [id, sourceId])).toBe(0);
    });

    it('matches people by email in the target organisation and leaves the rest blank', async () => {
      const edited: ProjectFile = JSON.parse(JSON.stringify(file));
      const stranger = '00000000-0000-4000-8000-0000000000aa';
      edited.people[stranger] = { name: 'Someone Elsewhere', email: 'nobody@elsewhere.test' };
      edited.tables.risk[0].owner_user_id = stranger;
      const result = await importProject(owner, targetOrg, edited);
      expect(result.unmatchedPeople).toEqual(['Someone Elsewhere']);
      const risks = await listRecords(owner, { orgId: targetOrg, projectId: result.projectId }, 'risk');
      expect(risks.filter((r) => r.owner_user_id === null).length).toBeGreaterThanOrEqual(1);
      expect(risks.some((r) => r.owner_user_id === owner.userId)).toBe(true);
      // The project code was taken by the first import, so this one gets the next free code.
      expect((await getProject(owner, targetOrg, result.projectId)).project.code).not.toBe(file.project.code);
    });

    it('treats the file as untrusted', async () => {
      const copy = () => JSON.parse(JSON.stringify(file)) as ProjectFile;
      await expect(importProject(owner, targetOrg, { hello: 'world' })).rejects.toMatchObject({ key: 'error.transferNotAFile' });
      await expect(importProject(owner, targetOrg, { ...copy(), version: 99 })).rejects.toMatchObject({ key: 'error.transferVersion' });

      // Tables and columns the file invents are ignored; it cannot reach other tables or other projects.
      const sneaky = copy();
      const usersBefore = await count('SELECT count(*) AS n FROM app_user');
      (sneaky.tables as Record<string, unknown>).app_user = [{ id: randomUUID(), email: 'evil@example.test', name: 'Evil', password_hash: 'x' }];
      (sneaky.tables as Record<string, unknown>)['task; DROP TABLE risk'] = [{ id: randomUUID() }];
      sneaky.project.org_id = orgId;
      sneaky.project.id = projectId;
      sneaky.tables.task[0].project_id = projectId;
      sneaky.tables.task[0]['name = name; --'] = 'x';
      const tasksInVictim = await tableCount('task', projectId);
      const result = await importProject(owner, targetOrg, sneaky);
      expect(await count('SELECT count(*) AS n FROM app_user')).toBe(usersBefore);
      expect(await tableCount('task', projectId)).toBe(tasksInVictim);
      expect((await getProject(owner, targetOrg, result.projectId)).project.id).toBe(result.projectId);
      expect(await tableCount('task', result.projectId)).toBe(file.tables.task.length);

      // A link to a record that is not in the file is dropped, or the row is left out if it cannot stand without it.
      const broken = copy();
      broken.tables.task[0].phase_id = randomUUID();
      broken.tables.gate_criterion[0].gate_id = randomUUID();
      const partial = await importProject(owner, targetOrg, broken);
      expect(await tableCount('task', partial.projectId)).toBe(file.tables.task.length);
      expect(await count('SELECT count(*) AS n FROM gate_criterion c JOIN quality_gate g ON g.id = c.gate_id WHERE g.project_id = $1', [partial.projectId])).toBe(file.tables.gate_criterion.length - 1);

      // A value the database refuses stops the whole import; nothing is half-created.
      const projectsBefore = await count('SELECT count(*) AS n FROM project WHERE org_id = $1', [targetOrg]);
      const damaged = copy();
      damaged.tables.task[0].start_date = 'not a date';
      await expect(importProject(owner, targetOrg, damaged)).rejects.toMatchObject({ key: 'error.transferDamaged' });
      const invalid = copy();
      invalid.tables.task[0].progress = 500;
      await expect(importProject(owner, targetOrg, invalid)).rejects.toMatchObject({ key: 'error.transferDamaged' });
      expect(await count('SELECT count(*) AS n FROM project WHERE org_id = $1', [targetOrg])).toBe(projectsBefore);
    });
  });

  describe('e-signature', () => {
    const scope = () => ({ orgId, projectId });
    const pm = () => people.project_manager;
    const sponsor = () => people.executive_sponsor;
    /** The codes "emailed" during the test, by recipient address. */
    const codes = new Map<string, string>();
    let changeId: string;
    const find = async (id: string) => (await listSignatureRequests(owner, scope())).find((r) => r.id === id)!;
    const codeFor = async (actor: Actor, id: string) => {
      await sendSigningCode(actor, scope(), id);
      return codes.get(actor.email)!;
    };

    it('hashes the same content the same way, whatever order it is written in', () => {
      expect(canonical({ b: 1, a: [{ d: null, c: 'x' }] })).toBe('{"a":[{"c":"x","d":null}],"b":1}');
      expect(fingerprintOf({ a: 1, b: 2 })).toBe(fingerprintOf({ b: 2, a: 1 }));
      expect(fingerprintOf({ a: 1 })).not.toBe(fingerprintOf({ a: 2 }));
    });

    it('needs email to send the code, and freezes a copy of the record when asked', async () => {
      changeId = await saveRecord(pm(), scope(), 'change', null, { title: 'Extend hypercare by two weeks', description: 'Requested by operations', change_type: 'timeline', requested_by_user_id: pm().userId, timeline_impact_days: '14' });
      await expect(requestSignatures(people.viewer, scope(), { targetType: 'change', targetId: changeId, signerIds: [pm().userId], order: 'parallel' })).rejects.toBeInstanceOf(PermissionError);
      await expect(requestSignatures(pm(), scope(), { targetType: 'change', targetId: changeId, signerIds: [], order: 'parallel' })).rejects.toMatchObject({ key: 'error.signersRequired' });
      const id = await requestSignatures(pm(), scope(), { targetType: 'change', targetId: changeId, signerIds: [pm().userId], order: 'parallel' });
      const request = await find(id);
      expect(request).toMatchObject({ status: 'pending', target_label: expect.stringContaining('Extend hypercare'), record_no: expect.stringMatching(/-SIG-001$/) });
      expect(request.snapshot).toMatchObject({ title: 'Extend hypercare by two weeks', timeline_impact_days: 14 });
      expect(request.fingerprint).toBe(fingerprintOf(request.snapshot));
      // No mail server: the code cannot be sent, so nobody can sign.
      await expect(sendSigningCode(pm(), scope(), id)).rejects.toMatchObject({ key: 'error.signNeedsMail' });
      await cancelRequest(pm(), scope(), id);
      expect((await find(id)).status).toBe('cancelled');
      await expect(cancelRequest(pm(), scope(), id)).rejects.toMatchObject({ key: 'error.signNotPending' });

      Object.assign(process.env, { SMTP_HOST: 'mail.example.test', MAIL_FROM: 'tuffy@example.test', APP_URL: 'https://tuffy.example.test' });
      setSenderForTests(async (_settings, mail) => {
        const code = /\n(\d{6})\n/.exec(mail.text)?.[1];
        if (code) codes.set(mail.to, code);
      });
    });

    it('signs in order, with a one-time code that expires and locks', async () => {
      const id = await requestSignatures(pm(), scope(), { targetType: 'change', targetId: changeId, signerIds: [pm().userId, sponsor().userId], order: 'sequential', message: 'Please sign' });
      // Only the first in line can act; an outsider to the request cannot at all.
      await expect(sendSigningCode(sponsor(), scope(), id)).rejects.toBeInstanceOf(PermissionError);
      await expect(sendSigningCode(owner, scope(), id)).rejects.toBeInstanceOf(PermissionError);
      expect((await myWork(pm(), orgId)).approvals.map((a) => [a.id, a.module])).toContainEqual([id, 'signatures']);
      expect((await myWork(sponsor(), orgId)).approvals.some((a) => a.id === id)).toBe(false);

      await expect(signRequest(pm(), scope(), id, { code: '000000', name: 'Person PM' })).rejects.toMatchObject({ key: 'error.codeExpired' });
      const code = await codeFor(pm(), id);
      expect(code).toMatch(/^\d{6}$/);
      // Only a hash of the code is kept.
      const stored = await pool().query('SELECT code_hash FROM signature_signer WHERE request_id = $1 AND user_id = $2', [id, pm().userId]);
      expect(stored.rows[0].code_hash).toHaveLength(64);
      expect(stored.rows[0].code_hash).not.toContain(code);

      const wrong = code === '111111' ? '222222' : '111111';
      await expect(signRequest(pm(), scope(), id, { code, name: ' ' })).rejects.toMatchObject({ key: 'error.signNameRequired' });
      for (let i = 0; i < 5; i++) await expect(signRequest(pm(), scope(), id, { code: wrong, name: 'Person PM' })).rejects.toMatchObject({ key: 'error.codeWrong' });
      // After five wrong codes even the right one is refused, until a new code is sent.
      await expect(signRequest(pm(), scope(), id, { code, name: 'Person PM' })).rejects.toMatchObject({ key: 'error.codeLocked' });
      const fresh = await codeFor(pm(), id);
      await pool().query(`UPDATE signature_signer SET code_expires_at = now() - interval '1 minute' WHERE request_id = $1 AND user_id = $2`, [id, pm().userId]);
      await expect(signRequest(pm(), scope(), id, { code: fresh, name: 'Person PM' })).rejects.toMatchObject({ key: 'error.codeExpired' });
      await signRequest(pm(), scope(), id, { code: await codeFor(pm(), id), name: 'Priya Manager' });

      let request = await find(id);
      expect(request.status).toBe('pending');
      expect(request.signers[0]).toMatchObject({ status: 'signed', signed_name: 'Priya Manager' });
      // A used code cannot be used again, and now it is the sponsor's turn.
      await expect(signRequest(pm(), scope(), id, { code: fresh, name: 'Priya Manager' })).rejects.toBeInstanceOf(PermissionError);
      expect((await myWork(sponsor(), orgId)).approvals.some((a) => a.id === id)).toBe(true);
      await signRequest(sponsor(), scope(), id, { code: await codeFor(sponsor(), id), name: 'Sam Sponsor' });

      request = await find(id);
      expect(request.status).toBe('completed');
      expect(request.certificate_document_id).toBeTruthy();
      // The certificate is a real PDF in the document register.
      const doc = (await listRecords(owner, scope(), 'document')).find((d) => d.id === request.certificate_document_id)!;
      expect(doc).toMatchObject({ doc_type: 'signoff_certificate', status: 'approved', version: 1 });
      const version = (await listVersions(owner, scope())).find((v) => v.document_id === doc.id)!;
      const pdf = await getVersionFile(owner, scope(), version.id);
      expect(pdf.fileName).toMatch(/-SIG-002-certificate\.pdf$/);
      expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-');
      await expect(sendSigningCode(sponsor(), scope(), id)).rejects.toMatchObject({ key: 'error.signNotPending' });
    });

    it('stops signing when the record changes after the request', async () => {
      const id = await requestSignatures(pm(), scope(), { targetType: 'change', targetId: changeId, signerIds: [pm().userId, sponsor().userId], order: 'parallel' });
      await signRequest(pm(), scope(), id, { code: await codeFor(pm(), id), name: 'Priya Manager' });
      // Touching a workflow-only field does not matter; changing the content does.
      await pool().query('UPDATE change_request SET updated_at = now() WHERE id = $1', [changeId]);
      const code = await codeFor(sponsor(), id);
      const change = (await listRecords(owner, scope(), 'change')).find((c) => c.id === changeId)!;
      await saveRecord(pm(), scope(), 'change', changeId, { ...change, timeline_impact_days: '30' });
      await expect(signRequest(sponsor(), scope(), id, { code, name: 'Sam Sponsor' })).rejects.toMatchObject({ key: 'error.signChanged' });
      const request = await find(id);
      expect(request.status).toBe('changed');
      expect(request.signers.map((s) => s.status)).toEqual(['signed', 'waiting']);
      expect(request.certificate_document_id).toBeNull();
      await expect(sendSigningCode(sponsor(), scope(), id)).rejects.toMatchObject({ key: 'error.signNotPending' });
    });

    it('lets a signer decline with a reason, which ends the request', async () => {
      const id = await requestSignatures(pm(), scope(), { targetType: 'change', targetId: changeId, signerIds: [sponsor().userId], order: 'parallel' });
      await expect(declineRequest(sponsor(), scope(), id, '  ')).rejects.toMatchObject({ key: 'error.declineReasonRequired' });
      await expect(declineRequest(pm(), scope(), id, 'Not mine')).rejects.toBeInstanceOf(PermissionError);
      await declineRequest(sponsor(), scope(), id, 'The cost is not covered');
      const request = await find(id);
      expect(request.status).toBe('declined');
      expect(request.signers[0]).toMatchObject({ status: 'declined', decline_reason: 'The cost is not covered' });
    });

    it('signs a document by the hash of its file, and only records that qualify', async () => {
      const docId = await saveRecord(owner, scope(), 'document', null, { title: 'Cutover plan', doc_type: 'cutover_plan' });
      await expect(requestSignatures(pm(), scope(), { targetType: 'document', targetId: docId, signerIds: [pm().userId], order: 'parallel' })).rejects.toMatchObject({ key: 'error.signNeedsFile' });
      await addVersion(owner, scope(), docId, { fileName: 'plan-v1.txt', bytes: new TextEncoder().encode('version one') });
      const id = await requestSignatures(pm(), scope(), { targetType: 'document', targetId: docId, signerIds: [pm().userId], order: 'parallel' });
      expect((await find(id)).snapshot).toMatchObject({ file_name: 'plan-v1.txt', file_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
      // A new file is a different document to sign.
      await addVersion(owner, scope(), docId, { fileName: 'plan-v2.txt', bytes: new TextEncoder().encode('version two') });
      await expect(sendSigningCode(pm(), scope(), id)).rejects.toMatchObject({ key: 'error.signChanged' });

      const draft = await generateReport(pm(), scope(), { reportType: 'ad_hoc', periodStart: '2027-07-01', periodEnd: '2027-07-07' });
      await expect(requestSignatures(pm(), scope(), { targetType: 'status_report', targetId: draft, signerIds: [pm().userId], order: 'parallel' })).rejects.toMatchObject({ key: 'error.signNeedsFinal' });
      const activity = (await listRecords(owner, scope(), 'cutover')).find((a) => !a.is_checkpoint)!;
      await expect(requestSignatures(pm(), scope(), { targetType: 'cutover', targetId: activity.id, signerIds: [pm().userId], order: 'parallel' })).rejects.toMatchObject({ key: 'error.signNeedsCheckpoint' });
      await expect(requestSignatures(pm(), scope(), { targetType: 'task', targetId: docId, signerIds: [pm().userId], order: 'parallel' })).rejects.toMatchObject({ key: 'error.valueInvalid' });
      const signable = await listSignable(pm(), scope());
      expect(signable.gate).toHaveLength(6);
      expect(signable.status_report.length).toBeGreaterThan(0);
      // Two checkpoints from the default runbook, and one added by the cutover import.
      expect(signable.cutover).toHaveLength(3);

      for (const key of ['SMTP_HOST', 'MAIL_FROM', 'APP_URL']) delete process.env[key];
      setSenderForTests(null);
    });
  });

  describe('editing templates', () => {
    let lab: string;
    let made: string;
    const content = async (type: string): Promise<TemplateContent> => {
      const { tasks, criteria, workstreams, modules } = await getTemplate(owner, lab, type);
      return { tasks, criteria, workstreams, modules };
    };
    const builtInRows = () => count(`SELECT count(*) AS n FROM template_task k JOIN template_variant v ON v.key = k.variant_key WHERE v.org_id IS NULL`);
    const base = { startDate: '2028-01-01', endDate: '2028-12-31', budget: 1000, currency: 'USD' };

    it('shows every project type with its built-in template', async () => {
      lab = await createOrg(owner, { name: 'Template Lab' });
      await addMember(owner, lab, { name: people.viewer.name, email: people.viewer.email, role: 'viewer' });
      const list = await listTemplates(owner, lab);
      expect(list.every((x) => !x.customised)).toBe(true);
      expect(list.find((x) => x.projectType === 'new_implementation')!.tasks).toBeGreaterThan(10);
      // Custom starts empty.
      expect(list.find((x) => x.projectType === 'custom')!.tasks).toBe(0);
      const tpl = await getTemplate(people.viewer, lab, 'new_implementation');
      expect(tpl.phases).toHaveLength(6);
      expect(tpl.gates.length).toBeGreaterThan(0);
      await expect(getTemplate(owner, lab, 'nope')).rejects.toBeInstanceOf(NotFoundError);
    });

    it('saves a version for one organisation and leaves the built-in template alone', async () => {
      const before = await builtInRows();
      const c = await content('new_implementation');
      const gate = c.criteria[0].gate_code;
      const off = (await getTemplate(owner, lab, 'new_implementation')).moduleList.find((m) => m.can_disable && c.modules[m.key])!.key;
      const never = (await getTemplate(owner, lab, 'new_implementation')).moduleList.find((m) => !m.can_disable)!.key;
      const next: TemplateContent = {
        tasks: [
          ...c.tasks.slice(0, 2),
          { phase_sort: 3, name: ' Lab kick-off ', is_milestone: true, milestone_type: 'other', start_pct: 0, end_pct: 40 },
        ],
        criteria: [...c.criteria.filter((x) => x.gate_code !== gate), { gate_code: gate, text: 'Lab charter signed', category: 'approval', mandatory: true }],
        workstreams: [{ name: 'Finance', kind: 'sap_module' }, { name: 'Change', kind: 'business' }],
        modules: { ...c.modules, [off]: false, [never]: false },
      };
      await expect(saveTemplate(people.viewer, lab, 'new_implementation', next)).rejects.toBeInstanceOf(PermissionError);
      await saveTemplate(owner, lab, 'new_implementation', next);

      const tpl = await getTemplate(owner, lab, 'new_implementation');
      expect(tpl.customised).toBe(true);
      expect(tpl.tasks).toHaveLength(3);
      // A milestone is one day: it starts where it ends.
      expect(tpl.tasks.find((x) => x.name === 'Lab kick-off')).toMatchObject({ phase_sort: 3, is_milestone: true, start_pct: 40, end_pct: 40 });
      expect(tpl.criteria.filter((x) => x.gate_code === gate)).toEqual([{ gate_code: gate, text: 'Lab charter signed', category: 'approval', mandatory: true }]);
      expect(tpl.workstreams.map((w) => w.name)).toEqual(['Finance', 'Change']);
      expect(tpl.modules[off]).toBe(false);
      // A module that cannot be switched off stays on.
      expect(tpl.modules[never]).toBe(true);

      // Nothing built in has changed, and the first organisation still gets the built-in template.
      expect(await builtInRows()).toBe(before);
      expect((await getTemplate(owner, orgId, 'new_implementation')).customised).toBe(false);
      expect((await getTemplate(owner, orgId, 'new_implementation')).tasks).toHaveLength(c.tasks.length);
      expect((await listTemplates(owner, lab)).filter((x) => x.customised).map((x) => x.projectType)).toEqual(['new_implementation']);
      expect(await listAudit(owner, lab, { entityType: 'template' })).toHaveLength(1);

      // A second save changes the same copy.
      await saveTemplate(owner, lab, 'new_implementation', { ...next, workstreams: [...next.workstreams, { name: 'Data', kind: 'business' }] });
      expect(await count('SELECT count(*) AS n FROM template_variant WHERE org_id = $1', [lab])).toBe(1);
      expect((await getTemplate(owner, lab, 'new_implementation')).workstreams).toHaveLength(3);
    });

    it('refuses content that makes no sense', async () => {
      const c = await content('new_implementation');
      const task = { phase_sort: 1, name: 'T', is_milestone: false, milestone_type: null, start_pct: 0, end_pct: 50 };
      const save = (change: Partial<TemplateContent>) => saveTemplate(owner, lab, 'new_implementation', { ...c, ...change });
      await expect(save({ tasks: [{ ...task, name: ' ' }] })).rejects.toBeInstanceOf(ValidationError);
      await expect(save({ tasks: [{ ...task, phase_sort: 99 }] })).rejects.toBeInstanceOf(ValidationError);
      await expect(save({ tasks: [{ ...task, end_pct: 120 }] })).rejects.toBeInstanceOf(ValidationError);
      await expect(save({ tasks: [{ ...task, start_pct: 60 }] })).rejects.toMatchObject({ key: 'error.endBeforeStart' });
      await expect(save({ tasks: [{ ...task, is_milestone: true, milestone_type: 'party' }] })).rejects.toBeInstanceOf(ValidationError);
      await expect(save({ criteria: [{ gate_code: 'G99', text: 'x', category: 'approval', mandatory: false }] })).rejects.toBeInstanceOf(ValidationError);
      await expect(save({ criteria: [{ gate_code: c.criteria[0].gate_code, text: 'x', category: 'nope', mandatory: false }] })).rejects.toBeInstanceOf(ValidationError);
      await expect(save({ workstreams: [{ name: 'A', kind: 'business' }, { name: 'a', kind: 'business' }] })).rejects.toMatchObject({ key: 'error.workstreamTwice' });
      // A refused save changes nothing.
      expect((await getTemplate(owner, lab, 'new_implementation')).tasks).toHaveLength(3);
    });

    it('starts new projects in that organisation from its own version', async () => {
      made = await createProject(owner, lab, { ...base, name: 'Lab project', projectType: 'new_implementation' });
      const scope = { orgId: lab, projectId: made };
      const tasks = await listTasks(owner, lab, made);
      expect(tasks.map((x) => x.name).sort()).toContain('Lab kick-off');
      expect(tasks).toHaveLength(3);
      expect(await count('SELECT count(*) AS n FROM project_workstream WHERE project_id = $1', [made])).toBe(3);
      expect(await count(`SELECT count(*) AS n FROM gate_criterion c JOIN quality_gate g ON g.id = c.gate_id WHERE g.project_id = $1 AND c.text = 'Lab charter signed'`, [made])).toBe(1);
      expect(await count('SELECT count(*) AS n FROM project_module WHERE project_id = $1 AND NOT enabled', [made])).toBeGreaterThan(0);
      // The default runbook still knows which method the project follows.
      expect(await generateRunbook(owner, scope)).toBe(15);
      // An export names the built-in template, because the copy exists only here.
      expect((await exportProject(owner, scope)).project.variant_key).toBe('sap_activate_new_implementation');
      // A project in the first organisation is not affected.
      expect((await listTasks(owner, orgId, projectId)).length).toBeGreaterThan(10);
    });

    it('lets the Custom type be given starter tasks', async () => {
      const c = await content('custom');
      expect(c.tasks).toEqual([]);
      await saveTemplate(owner, lab, 'custom', { ...c, tasks: [{ phase_sort: 1, name: 'Agree the plan', is_milestone: false, milestone_type: null, start_pct: 10, end_pct: 90 }] });
      const id = await createProject(owner, lab, { ...base, name: 'Lab custom', projectType: 'custom' });
      expect((await listTasks(owner, lab, id)).map((x) => x.name)).toEqual(['Agree the plan']);
    });

    it('goes back to the built-in template without touching existing projects', async () => {
      await expect(resetTemplate(people.viewer, lab, 'new_implementation')).rejects.toBeInstanceOf(PermissionError);
      await resetTemplate(owner, lab, 'new_implementation');
      const tpl = await getTemplate(owner, lab, 'new_implementation');
      expect(tpl.customised).toBe(false);
      expect(tpl.tasks.length).toBeGreaterThan(10);
      expect(await count(`SELECT count(*) AS n FROM template_variant WHERE org_id = $1 AND key LIKE '%new_implementation'`, [lab])).toBe(0);
      // The project made from the copy keeps its content and points at a template that still exists.
      expect(await listTasks(owner, lab, made)).toHaveLength(3);
      expect(await count(`SELECT count(*) AS n FROM project WHERE id = $1 AND variant_key = 'sap_activate_new_implementation'`, [made])).toBe(1);
      // Resetting what is already built in does nothing.
      await resetTemplate(owner, lab, 'new_implementation');
      const fresh = await createProject(owner, lab, { ...base, name: 'Lab after reset', projectType: 'new_implementation' });
      expect((await listTasks(owner, lab, fresh)).length).toBeGreaterThan(10);
    });
  });

  it('lists the audit log for an admin, newest first, with filters', async () => {
    const all = await listAudit(owner, orgId, { limit: 1000 });
    expect(all.length).toBeGreaterThan(100);
    expect(all[0].id > all[1].id || Number(all[0].id) > Number(all[1].id)).toBe(true);
    const phases = await listAudit(owner, orgId, { entityType: 'phase', action: 'seeded' });
    expect(phases).toHaveLength(48);
    expect(phases.every((r) => r.user_name === 'Olive Owner')).toBe(true);
  });
});
