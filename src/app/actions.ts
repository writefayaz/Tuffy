'use server';

import { revalidatePath } from 'next/cache';
import { t } from '@/i18n';
import { clerkSettings } from '@/lib/clerkSettings';
import * as accounts from '@/server/accounts';
import * as agents from '@/server/agents';
import type { Actor } from '@/server/actor';
import { AppError } from '@/server/errors';
import * as dashboards from '@/server/dashboards';
import * as delivery from '@/server/delivery';
import * as demo from '@/server/demo';
import * as money from '@/server/money';
import * as notifications from '@/server/notifications';
import * as orgs from '@/server/orgs';
import * as planImport from '@/server/planImport';
import * as portfolio from '@/server/portfolio';
import * as reports from '@/server/reports';
import * as sample from '@/server/sample';
import * as sheetImport from '@/server/sheetImport';
import * as signatures from '@/server/signatures';
import * as templates from '@/server/templates';
import * as projects from '@/server/projects';
import * as records from '@/server/records';
import { clearSessionCookie, currentActor, sessionToken, setSessionCookie } from '@/server/session';

export type Result<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

/** Turns data-layer errors into a message the screen can show; anything else is logged. */
async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, error: t(err.key, err.vars) };
    console.error(err);
    return { ok: false, error: t('error.unexpected') };
  }
}

async function withActor<T>(fn: (actor: Actor) => Promise<T>): Promise<Result<T>> {
  return run(async () => {
    const actor = await currentActor();
    if (!actor) throw new AppError('error.forbidden', 401);
    const result = await fn(actor);
    revalidatePath('/', 'layout');
    return result;
  });
}

// ---------------------------------------------------------------- accounts

/** Sets the session cookie and, in demo mode, makes sure the person has their workspace before the first page loads. */
async function openSession(token: string) {
  await setSessionCookie(token);
  const actor = await accounts.actorFromToken(token);
  if (actor) await demo.ensureDemoWorkspace(actor);
}

export async function signInAction(email: string, password: string) {
  return run(async () => {
    await openSession(await accounts.signIn(email, password));
  });
}

export async function signUpAction(input: { name: string; email: string; password: string }) {
  return run(async () => {
    await openSession(await accounts.signUp(input));
  });
}

export async function signOutAction() {
  return run(async () => {
    const token = await sessionToken();
    if (token) await accounts.signOut(token);
    await clearSessionCookie();
    // With Clerk login on, the browser must also end its Clerk session; the caller goes there next.
    return { next: clerkSettings() ? '/sign-out' : '/sign-in' };
  });
}

export async function setViewAsAction(orgId: string, role: string | null) {
  return withActor(async (actor) => {
    const token = await sessionToken();
    await accounts.setViewAs(token!, actor, orgId, role);
  });
}

// ---------------------------------------------------------------- organisations

export async function createOrgAction(input: orgs.OrgInput) {
  return withActor((actor) => orgs.createOrg(actor, input));
}

export async function updateOrgAction(orgId: string, input: orgs.OrgInput & { aiEnabled?: boolean }) {
  return withActor((actor) => orgs.updateOrg(actor, orgId, input));
}

export async function saveTemplateAction(orgId: string, projectType: string, input: templates.TemplateContent) {
  return withActor((actor) => templates.saveTemplate(actor, orgId, projectType, input));
}

export async function resetTemplateAction(orgId: string, projectType: string) {
  return withActor((actor) => templates.resetTemplate(actor, orgId, projectType));
}

export async function addMemberAction(orgId: string, input: { name: string; email: string; role: string; password?: string }) {
  return withActor((actor) => orgs.addMember(actor, orgId, input));
}

export async function changeMemberRoleAction(orgId: string, userId: string, role: string) {
  return withActor((actor) => orgs.changeMemberRole(actor, orgId, userId, role));
}

export async function removeMemberAction(orgId: string, userId: string) {
  return withActor((actor) => orgs.removeMember(actor, orgId, userId));
}

// ---------------------------------------------------------------- projects

type Scope = { orgId: string; projectId: string };

export async function createProjectAction(orgId: string, input: projects.ProjectInput) {
  return withActor((actor) => projects.createProject(actor, orgId, input));
}

export async function updateProjectAction(scope: Scope, input: Omit<projects.ProjectInput, 'projectType' | 'currentPhase' | 'code'>) {
  return withActor((actor) => projects.updateProject(actor, scope, input));
}

export async function addPhaseAction(scope: Scope, name: string) {
  return withActor((actor) => projects.addPhase(actor, scope, name));
}

export async function renamePhaseAction(scope: Scope, phaseId: string, name: string) {
  return withActor((actor) => projects.renamePhase(actor, scope, phaseId, name));
}

export async function movePhaseAction(scope: Scope, phaseId: string, direction: 'up' | 'down') {
  return withActor((actor) => projects.movePhase(actor, scope, phaseId, direction));
}

export async function removePhaseAction(scope: Scope, phaseId: string) {
  return withActor((actor) => projects.removePhase(actor, scope, phaseId));
}

export async function setCurrentPhaseAction(scope: Scope, phaseId: string) {
  return withActor((actor) => projects.setCurrentPhase(actor, scope, phaseId));
}

export async function setModuleAction(scope: Scope, moduleKey: string, enabled: boolean) {
  return withActor((actor) => projects.setModule(actor, scope, moduleKey, enabled));
}

export async function setProjectMemberAction(scope: Scope, userId: string, roles: string[]) {
  return withActor((actor) => projects.setProjectMember(actor, scope, userId, roles));
}

export async function removeProjectMemberAction(scope: Scope, userId: string) {
  return withActor((actor) => projects.removeProjectMember(actor, scope, userId));
}

// ---------------------------------------------------------------- registers and delivery

export async function saveRecordAction(scope: Scope, register: string, id: string | null, values: Record<string, unknown>) {
  return withActor((actor) => records.saveRecord(actor, scope, register, id, values));
}

export async function deleteRecordAction(scope: Scope, register: string, id: string) {
  return withActor((actor) => records.deleteRecord(actor, scope, register, id));
}

export async function convertRiskAction(scope: Scope, riskId: string) {
  return withActor((actor) => delivery.convertRiskToIssue(actor, scope, riskId));
}

export async function completeActionsAction(scope: Scope, ids: string[]) {
  return withActor((actor) => delivery.completeActions(actor, scope, ids));
}

export async function requestApprovalAction(scope: Scope, register: delivery.ApprovalRegister, id: string, approverUserId: string) {
  return withActor((actor) => delivery.requestApproval(actor, scope, register, id, approverUserId));
}

export async function withdrawApprovalAction(scope: Scope, register: delivery.ApprovalRegister, id: string) {
  return withActor((actor) => delivery.withdrawApproval(actor, scope, register, id));
}

export async function answerApprovalAction(
  scope: Scope,
  register: delivery.ApprovalRegister,
  id: string,
  answer: 'approve' | 'reject' | 'request_changes',
  comment?: string,
) {
  return withActor((actor) => delivery.answerApproval(actor, scope, register, id, answer, comment));
}

export async function saveCriterionAction(scope: Scope, gateId: string, criterionId: string | null, input: delivery.CriterionInput) {
  return withActor((actor) => delivery.saveCriterion(actor, scope, gateId, criterionId, input));
}

export async function deleteCriterionAction(scope: Scope, criterionId: string) {
  return withActor((actor) => delivery.deleteCriterion(actor, scope, criterionId));
}

export async function moveCriterionAction(scope: Scope, criterionId: string, direction: 'up' | 'down') {
  return withActor((actor) => delivery.moveCriterion(actor, scope, criterionId, direction));
}

export async function updateCriterionAction(scope: Scope, criterionId: string, status: string) {
  return withActor((actor) => delivery.updateCriterion(actor, scope, criterionId, { status }));
}

export async function decideGateAction(
  scope: Scope,
  gateId: string,
  input: { decision: 'pass' | 'conditional' | 'fail'; conditions?: string; conditionsDue?: string; notes?: string },
) {
  return withActor((actor) => delivery.decideGate(actor, scope, gateId, input));
}

export async function setBaselineAction(scope: Scope) {
  return withActor((actor) => delivery.setBaseline(actor, scope));
}

export async function importTestCasesAction(scope: Scope, input: { rows: Record<string, unknown>[]; source: string }) {
  return withActor((actor) => sheetImport.importTestCases(actor, scope, input));
}

export async function importCutoverAction(scope: Scope, input: { rows: Record<string, unknown>[]; source: string }) {
  return withActor((actor) => sheetImport.importCutover(actor, scope, input));
}

export async function importPlanAction(scope: Scope, input: planImport.PlanImportInput) {
  return withActor((actor) => planImport.importPlan(actor, scope, input));
}

export async function setAllocationAction(scope: Scope, resourceId: string, month: string, value: number) {
  return withActor((actor) => money.setAllocation(actor, scope, resourceId, month, value));
}

export async function testCaseToIssueAction(scope: Scope, caseId: string) {
  return withActor((actor) => delivery.testCaseToIssue(actor, scope, caseId));
}

export async function generateRunbookAction(scope: Scope) {
  return withActor((actor) => delivery.generateRunbook(actor, scope));
}

// ---------------------------------------------------------------- reporting and portfolio

export async function generateReportAction(scope: Scope, input: { reportType: string; periodStart: string; periodEnd: string }) {
  return withActor((actor) => reports.generateReport(actor, scope, input));
}

export async function updateReportAction(scope: Scope, id: string, input: reports.ReportText & { refresh?: boolean }) {
  return withActor((actor) => reports.updateReport(actor, scope, id, input));
}

export async function finalizeReportAction(scope: Scope, id: string) {
  return withActor((actor) => reports.finalizeReport(actor, scope, id));
}

export async function deleteReportAction(scope: Scope, id: string) {
  return withActor((actor) => reports.deleteReport(actor, scope, id));
}

export async function setRateAction(orgId: string, input: { currency: string; rate: number; asOf: string }) {
  return withActor((actor) => portfolio.setRate(actor, orgId, input));
}

export async function createDashboardAction(scope: Scope, input: { name: string; template: string; visibility: string }) {
  return withActor((actor) => dashboards.createDashboard(actor, scope, input));
}

export async function deleteDashboardAction(scope: Scope, id: string) {
  return withActor((actor) => dashboards.deleteDashboard(actor, scope, id));
}

export async function addWidgetAction(scope: Scope, id: string, input: { title: string; type: string; source: string; groupBy?: string }) {
  return withActor((actor) => dashboards.addWidget(actor, scope, id, input));
}

export async function removeWidgetAction(scope: Scope, id: string, widgetId: string) {
  return withActor((actor) => dashboards.removeWidget(actor, scope, id, widgetId));
}

// ---------------------------------------------------------------- agents

export async function runRaidAgentAction(scope: Scope, notes: string) {
  return withActor((actor) => agents.runRaidAgent(actor, scope, notes));
}

export async function runHealthAgentAction(scope: Scope) {
  return withActor((actor) => agents.runHealthAgent(actor, scope));
}

export async function runReportAgentAction(scope: Scope, reportId: string) {
  return withActor((actor) => agents.runReportAgent(actor, scope, reportId));
}

export async function applyReportDraftAction(scope: Scope, runId: string) {
  return withActor((actor) => agents.useReportDraft(actor, scope, runId));
}

export async function acceptProposalAction(scope: Scope, id: string, edits?: Record<string, unknown>) {
  return withActor((actor) => agents.acceptProposal(actor, scope, id, edits));
}

export async function rejectProposalAction(scope: Scope, id: string, reason?: string) {
  return withActor((actor) => agents.rejectProposal(actor, scope, id, reason));
}

export async function createSampleProjectAction(orgId: string) {
  return withActor((actor) => sample.createSampleProject(actor, orgId));
}

// ---------------------------------------------------------------- email

export async function setMailPreferencesAction(input: { notifications: boolean; digest: boolean }) {
  return withActor((actor) => notifications.setMailPreferences(actor, input));
}

export async function sendTestMailAction() {
  return withActor((actor) => notifications.sendTestMail(actor));
}

// ---------------------------------------------------------------- signatures

export async function requestSignaturesAction(scope: Scope, input: { targetType: string; targetId: string; signerIds: string[]; order: string; message?: string }) {
  return withActor((actor) => signatures.requestSignatures(actor, scope, input));
}

export async function sendSigningCodeAction(scope: Scope, id: string) {
  return withActor((actor) => signatures.sendSigningCode(actor, scope, id));
}

export async function signRequestAction(scope: Scope, id: string, input: { code: string; name: string }) {
  return withActor((actor) => signatures.signRequest(actor, scope, id, input));
}

export async function declineRequestAction(scope: Scope, id: string, reason: string) {
  return withActor((actor) => signatures.declineRequest(actor, scope, id, reason));
}

export async function cancelRequestAction(scope: Scope, id: string) {
  return withActor((actor) => signatures.cancelRequest(actor, scope, id));
}
