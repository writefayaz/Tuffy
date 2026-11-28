import { addDays, todayIso } from '@/lib/dates';
import { addMonths } from '@/lib/forecast';
import type { Actor } from './actor';
import { createDashboard } from './dashboards';
import { decideGate, generateRunbook, testCaseToIssue, updateCriterion } from './delivery';
import { setAllocation } from './money';
import { createProject, listGates } from './projects';
import { listRecords, saveRecord, type Values } from './records';
import { generateReport, updateReport } from './reports';

/**
 * Creates a fictional S/4HANA programme with something in every module, so a new
 * installation has a project to explore. The company, people and figures are invented.
 * Everything is saved through the normal data layer, as the person who asked for it.
 */
export async function createSampleProject(actor: Actor, orgId: string): Promise<string> {
  const today = todayIso();
  const month = today.slice(0, 7);
  const day = (offset: number) => addDays(today, offset);
  const projectId = await createProject(actor, orgId, {
    name: 'Meridian Foods S/4HANA programme (sample)',
    description: 'A fictional programme that shows every module in use. Delete it when you no longer need it.',
    projectType: 'new_implementation',
    startDate: day(-150),
    endDate: day(215),
    status: 'in_progress',
    budget: 4_200_000,
    currency: 'USD',
  });
  const scope = { orgId, projectId };
  const me = actor.userId;
  const add = (register: string, values: Values) => saveRecord(actor, scope, register, null, values);
  const all = (register: string) => listRecords(actor, scope, register);

  // The first three gates have passed, so the project stands in Realize.
  for (const gate of (await listGates(actor, orgId, projectId)).slice(0, 3)) {
    for (const criterion of gate.criteria) await updateCriterion(actor, scope, criterion.id, { status: 'met' });
    await decideGate(actor, scope, gate.id, { decision: 'pass', notes: 'Sample data' });
  }
  const tasks = await all('task');
  for (const task of tasks) {
    if (String(task.end_date) < today) await saveRecord(actor, scope, 'task', task.id, { ...task, status: 'completed', progress: 100 });
    else if (String(task.start_date) <= today) await saveRecord(actor, scope, 'task', task.id, { ...task, status: 'in_progress', progress: 40, assignee_user_id: me });
  }
  await saveRecord(actor, scope, 'task', tasks.find((t) => t.name === 'Mock load 1')!.id, { ...tasks.find((t) => t.name === 'Mock load 1')!, status: 'delayed', progress: 20 });
  const task = (name: string) => tasks.find((t) => String(t.name).startsWith(name))!.id;
  await add('dependency', { predecessor_id: task('Configure the solution'), successor_id: task('Unit test') });
  await add('dependency', { predecessor_id: task('System integration test'), successor_id: task('User acceptance test') });
  await add('dependency', { predecessor_id: task('Mock load 1'), successor_id: task('Mock load 2'), lag_days: 5 });

  const ws = Object.fromEntries((await import('./records').then((m) => m.getLookups(actor, scope))).workstream.map((w) => [w.name, w.id]));
  const fi = ws['Finance (FI)'];
  const sd = ws['Sales and distribution (SD)'];
  const mm = ws['Materials management (MM)'];

  // Scope, change, build and documents.
  for (const [title, category, baseline] of [
    ['Record to report for all four legal entities', 'in_scope', true], ['Order to cash, domestic and export', 'in_scope', true],
    ['Procure to pay with three-way match', 'in_scope', true], ['Intercompany billing', 'in_scope', false], ['Payroll stays on the current system', 'out_of_scope', true],
    ['History older than five years is not migrated', 'assumption', true],
  ] as const) await add('scope', { title, category, in_baseline: baseline, status: baseline ? 'approved' : 'pending_review', workstream_id: fi });
  const change = await add('change', {
    title: 'Add intercompany billing', description: 'Group finance asked for it after the design workshops.', change_type: 'scope_addition',
    requested_by_user_id: me, budget_impact: 120000, timeline_impact_days: 10, status: 'approved',
  });
  await add('change', { title: 'Move go-live past the year-end close', description: 'Avoids cutover during the close.', change_type: 'timeline', requested_by_user_id: me, timeline_impact_days: 14, status: 'submitted' });
  const fs = await add('document', { title: 'FS: bank statement interface', doc_type: 'functional_spec', status: 'approved', author_user_id: me });
  await add('document', { title: 'Project charter', doc_type: 'project_charter', status: 'approved', author_user_id: me });
  await add('document', { title: 'Test strategy', doc_type: 'test_strategy', status: 'in_review', author_user_id: me });
  const done = { fs_status: 'approved', ts_status: 'approved', dev_status: 'completed', ut_status: 'passed' };
  const builds: string[] = [];
  for (const [title, type, stream, stages] of [
    ['Bank statement interface', 'interface', fi, { fs_document_id: fs, ts_status: 'in_progress' }],
    ['Dunning letter form', 'form', fi, { fs_status: 'approved', ts_status: 'approved', dev_status: 'in_progress' }],
    ['Customer master conversion', 'conversion', sd, { ...done, it_status: 'in_progress' }],
    ['Purchase order approval workflow', 'workflow', mm, { ...done, it_status: 'failed' }],
    ['Open items ageing report', 'report', fi, { ...done, it_status: 'passed', uat_status: 'in_progress' }],
    ['Credit limit check enhancement', 'enhancement', sd, { ...done, it_status: 'passed', uat_status: 'passed' }],
  ] as const) builds.push(await add('build', { title, object_type: type, workstream_id: stream, technical_owner_user_id: me, ...stages }));

  // RAID and governance.
  const meeting = await add('meeting', { title: 'Steering committee', meeting_type: 'steering_committee', meeting_date: day(-7), status: 'circulated', attendees: 'Sponsor, programme manager, workstream leads' });
  await add('risk', { title: 'Legacy customer data is of unknown quality', category: 'data_migration', probability: 3, impact: 4, owner_user_id: me, mitigation: 'Profile the top ten objects before mock load 2', status: 'mitigating' });
  await add('risk', { title: 'Key users are not released for acceptance testing', category: 'resource', probability: 3, impact: 3, owner_user_id: me });
  await add('risk', { title: 'Integration partner loses developers over the summer', category: 'vendor', probability: 2, impact: 3 });
  await add('issue', { title: 'Transport import to quality fails for pricing objects', severity: 'high', priority: 'high', reported_by_user_id: me, assignee_user_id: me, blocker: true, target_date: day(5) });
  await add('issue', { title: 'Test users lack the display role for cost centres', severity: 'medium', priority: 'medium', reported_by_user_id: me });
  await add('action', { description: 'Confirm the cutover weekend with the plant managers', assignee_user_id: me, due_date: day(-3), meeting_id: meeting });
  await add('action', { description: 'Send the mock load 1 reconciliation to finance', assignee_user_id: me, due_date: day(4), meeting_id: meeting });
  await add('decision', { title: 'Use the standard credit check', description: 'No custom credit logic; gaps are handled by process.', category: 'process_design', status: 'proposed', meeting_id: meeting });
  const phases = (await import('./projects').then((m) => m.getProject(actor, orgId, projectId))).phases;
  await add('lesson', { title: 'Book key users for workshops a month ahead', description: 'Two workshops slipped because diaries were full.', category: 'improvement', phase_id: phases[2].id, impact_area: 'people' });

  // Money and people.
  for (const [description, category, amount] of [
    ['S/4HANA subscription', 'software_subscriptions', 900000], ['Implementation partner', 'system_integrator_services', 1800000], ['Project team', 'internal_staff', 700000],
    ['Specialist contractors', 'contractors', 300000], ['Training', 'training_and_change', 150000], ['Travel', 'travel_expenses', 100000], ['Contingency', 'contingency', 250000],
  ] as const) await add('budget_line', { description, category, planned_amount: amount });
  const lead = await add('resource', { name: 'Anna Lindqvist', role_title: 'Finance lead', kind: 'payroll', annual_cost: 150000, cost_category: 'internal_staff' });
  const dev = await add('resource', { name: 'Omar Haddad', role_title: 'Integration developer', kind: 'contractor', day_rate: 850, cost_category: 'contractors', end_date: day(60) });
  await add('resource', { name: 'Partner build team', role_title: 'Delivery team', kind: 'contract_team', organisation: 'Bluewater Consulting' });
  for (let i = -4; i <= 6; i++) await setAllocation(actor, scope, lead, addMonths(month, i), 100);
  for (let i = -2; i <= 2; i++) await setAllocation(actor, scope, dev, addMonths(month, i), 15);
  const contract = await add('contract', { vendor: 'Bluewater Consulting', contract_value: 1800000, status: 'active', budget_category: 'system_integrator_services', reference: 'SOW-014' });
  for (const [name, amount, due, status] of [['Mobilisation', 300000, -120, 'paid'], ['Design sign-off', 450000, -20, 'invoiced'], ['Build complete', 600000, 70, 'planned'], ['Go-live', 450000, 215, 'planned']] as const) {
    await add('payment', { contract_id: contract, name, amount, due_date: day(due), status, ...(status === 'paid' ? { paid_on: day(due + 10) } : {}) });
  }
  await add('cost', { description: 'S/4HANA subscription, year 1', category: 'software_subscriptions', amount: 300000, cost_date: day(-110), vendor: 'SAP' });
  for (const [offset, amount] of [[-95, 11000], [-65, 16500], [-35, 9400], [-5, 6200]] as const) {
    await add('cost', { description: 'Workshop travel', category: 'travel_expenses', amount, cost_date: day(offset), vendor: 'Travel desk' });
  }
  await add('cost', { description: 'CR impact: Add intercompany billing', category: 'system_integrator_services', amount: 40000, cost_date: day(-10), change_request_id: change, budgeted: false });

  // Delivery.
  const o2c = await add('scenario', { title: 'Order to cash', cycle: 'sit', business_process: 'Sales', workstream_id: sd });
  const p2p = await add('scenario', { title: 'Procure to pay', cycle: 'sit', business_process: 'Purchasing', workstream_id: mm });
  const testCase = (title: string, scenario_id: string, more: Values = {}) =>
    add('test_case', { title, scenario_id, steps: 'Create the document\nPost it\nCheck the accounting entries', expected_result: 'Posted without errors', tester_user_id: me, ...more });
  await testCase('Standard sales order', o2c, { status: 'passed', build_object_id: builds[5] });
  await testCase('Credit limit block', o2c, { status: 'passed', build_object_id: builds[5] });
  const failed = await testCase('Dunning run', o2c, { status: 'failed', priority: 'high', build_object_id: builds[1], defect_description: 'The letter prints without the address block' });
  await testCase('Purchase order approval', p2p, { status: 'failed', priority: 'high', build_object_id: builds[3], defect_description: 'Approver is not found for plant 2000' });
  await testCase('Three-way match', p2p, { status: 'blocked' });
  await testCase('Vendor payment run', p2p);
  await testCaseToIssue(actor, scope, failed);
  await generateRunbook(actor, scope);
  const customers = await add('migration_object', { name: 'Customer master', record_volume: 12000, status: 'testing', source_system: 'Legacy ERP', owner_user_id: me });
  const openItems = await add('migration_object', { name: 'Open receivables', record_volume: 48000, status: 'build', source_system: 'Legacy ERP' });
  for (const [object_id, cycle, extracted, rejected] of [[customers, 'mock_1', 12000, 600], [customers, 'mock_2', 12000, 180], [openItems, 'mock_1', 48000, 3400]] as const) {
    await add('migration_load', { object_id, cycle, status: 'completed', extracted, loaded: extracted - rejected, rejected, actual_date: day(cycle === 'mock_1' ? -40 : -8) });
  }
  const course = await add('course', { name: 'Accounts receivable for clerks', mode: 'classroom', duration_hours: 4, status: 'ready', audience_text: 'Finance shared service', owner_user_id: me });
  await add('audience', { name: 'AR clerks', course_id: course, people_to_train: 40, trained: 14 });
  await add('audience', { name: 'Credit controllers', course_id: course, people_to_train: 12, trained: 12 });
  await add('session', { course_id: course, session_start: `${day(-14)}T09:00`, capacity: 15, attended: 14, status: 'completed', location: 'Training room 2' });
  await add('session', { course_id: course, session_start: `${day(21)}T09:00`, capacity: 15, location: 'Training room 2' });

  // Reporting.
  const report = await generateReport(actor, scope, { reportType: 'weekly', periodStart: day(-6), periodEnd: today });
  await updateReport(actor, scope, report, {
    commentary: 'Build is on plan. Integration testing found two defects, one of them blocking purchase order approval.',
    achievements: 'Mock load 2 for customer master finished with a 1.5% error rate, inside the 2% target.',
    planned_next: 'Fix the approval workflow, start user acceptance testing for order to cash.',
    decisions_needed: 'Approve moving go-live past the year-end close.',
  });
  await createDashboard(actor, scope, { name: 'Steering view', template: 'executive', visibility: 'main' });
  return projectId;
}
