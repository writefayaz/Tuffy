// Definitions of the registers (risks, issues, actions, ...). One definition drives the
// database columns that may be written, the validation, the table and the form, so a new
// register is mostly a new entry here.

export type FieldType =
  | 'text'
  | 'longtext'
  | 'select'
  | 'level' // a 1-to-4 scale stored as a number
  | 'date'
  | 'datetime' // a wall-clock time, 'YYYY-MM-DDTHH:MM', with no time zone
  | 'number'
  | 'decimal' // a number that may have a fraction, such as money or hours
  | 'bool'
  | 'user'
  | 'workstream'
  | 'phase'
  | 'task'
  | 'meeting'
  | 'risk'
  | 'issue'
  | 'decision'
  | 'document'
  | 'scope'
  | 'contract'
  | 'change'
  | 'scenario'
  | 'build'
  | 'activity'
  | 'migration_object'
  | 'course';

export interface FieldDef {
  /** Also the database column. */
  key: string;
  type: FieldType;
  required?: boolean;
  options?: readonly string[];
  /** Prefix for the option labels of a 'level' field, for example "p" gives opt.p1 to opt.p4. */
  levelPrefix?: string;
  inTable?: boolean;
  wide?: boolean;
  default?: string;
  min?: number;
  max?: number;
  /** Show the field only while another field has one of these values. */
  showWhen?: { field: string; in: readonly string[] };
}

export interface RegisterDef {
  key: string;
  table: string;
  /** Used in record numbers such as TW-RISK-014. Null for records without a number. */
  recordType: string | null;
  module: string;
  perms: {
    create: string;
    edit: string;
    delete: string;
    /** Lets people edit records they own: the permission, and the fields that name an owner. */
    editOwn?: { permission: string; ownerFields: string[] };
    /** Needed to see the register at all. Without it, membership of the project is enough. */
    view?: string;
  };
  /** Fields that are blanked, and cannot be changed, for people without this permission. */
  secret?: { permission: string; fields: string[] };
  /** The field shown as the record's name. */
  title: string;
  groupBy: string;
  fields: FieldDef[];
}

const PRIORITY = ['low', 'medium', 'high', 'critical'] as const;
const IMPACT_AREA = [
  'finance', 'logistics', 'hr', 'reporting', 'interfaces', 'data', 'security', 'platform', 'extensions',
  'cross_process', 'basis', 'btp', 'cross_module',
] as const;

/** The statuses a WRICEF stage can hold. */
export const STAGE_STATUS = ['not_started', 'in_progress', 'reviewed', 'code_review', 'approved', 'completed', 'passed', 'failed'] as const;
const WORK_STATUS = ['open', 'in_progress', 'done', 'not_applicable'] as const;
export const DOC_TYPES = [
  'project_charter', 'statement_of_work', 'project_plan', 'workshop_output', 'business_process_design', 'functional_spec',
  'technical_spec', 'configuration_rationale', 'interface_design', 'technical_architecture', 'security_concept',
  'migration_strategy', 'data_mapping', 'test_strategy', 'test_plan', 'test_evidence', 'training_material',
  'cutover_plan', 'steering_pack', 'meeting_minutes', 'status_report', 'signoff_certificate', 'support_handover', 'other',
] as const;

export const TEST_CYCLES = ['unit', 'sit', 'uat', 'regression', 'performance', 'cutover_dry_run'] as const;

export const BUDGET_CATEGORIES = [
  'software_subscriptions', 'system_integrator_services', 'internal_staff', 'contractors', 'infrastructure_hosting',
  'third_party_tools', 'data_migration', 'testing', 'training_and_change', 'travel_expenses', 'hypercare_support', 'contingency',
] as const;

export const REGISTERS: Record<string, RegisterDef> = {
  task: {
    key: 'task',
    table: 'task',
    recordType: null,
    module: 'plan',
    perms: { create: 'task.create', edit: 'task.edit', delete: 'task.delete' },
    title: 'name',
    groupBy: 'phase_id',
    fields: [
      { key: 'name', type: 'text', required: true, inTable: true, wide: true },
      { key: 'description', type: 'longtext', wide: true },
      { key: 'phase_id', type: 'phase' },
      { key: 'workstream_id', type: 'workstream' },
      { key: 'status', type: 'select', required: true, default: 'not_started', inTable: true,
        options: ['not_started', 'in_progress', 'completed', 'blocked', 'delayed'] },
      { key: 'priority', type: 'select', required: true, default: 'medium', options: PRIORITY, inTable: true },
      { key: 'start_date', type: 'date', required: true, inTable: true },
      { key: 'end_date', type: 'date', required: true, inTable: true },
      { key: 'progress', type: 'number', required: true, default: '0', min: 0, max: 100, inTable: true },
      { key: 'assignee_user_id', type: 'user', inTable: true },
      { key: 'is_milestone', type: 'bool' },
      { key: 'milestone_type', type: 'select', showWhen: { field: 'is_milestone', in: ['true'] },
        options: ['phase_gate', 'go_live', 'cutover_start', 'data_load', 'uat_signoff', 'training_complete', 'other'] },
    ],
  },
  risk: {
    key: 'risk',
    table: 'risk',
    recordType: 'RISK',
    module: 'risks',
    perms: { create: 'risk.create', edit: 'risk.edit', delete: 'risk.delete' },
    title: 'title',
    groupBy: 'status',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'category', type: 'select', inTable: true,
        options: ['data_migration', 'integration', 'change_management', 'technical', 'functional', 'cutover', 'resource',
          'vendor', 'timeline', 'budget', 'security', 'authorization', 'performance', 'licensing'] },
      { key: 'status', type: 'select', required: true, default: 'open', inTable: true,
        options: ['open', 'mitigating', 'escalated', 'accepted', 'resolved', 'converted'] },
      { key: 'probability', type: 'level', required: true, default: '2', levelPrefix: 'p' },
      { key: 'impact', type: 'level', required: true, default: '2', levelPrefix: 'i' },
      { key: 'owner_user_id', type: 'user', inTable: true },
      { key: 'mitigation', type: 'longtext', wide: true },
      { key: 'contingency', type: 'longtext', wide: true },
      { key: 'task_id', type: 'task' },
      { key: 'raised_date', type: 'date' },
      { key: 'target_date', type: 'date', inTable: true },
    ],
  },
  issue: {
    key: 'issue',
    table: 'issue',
    recordType: 'ISS',
    module: 'issues',
    perms: { create: 'issue.create', edit: 'issue.edit', delete: 'issue.delete' },
    title: 'title',
    groupBy: 'status',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'description', type: 'longtext', wide: true },
      { key: 'status', type: 'select', required: true, default: 'open', inTable: true,
        options: ['open', 'in_progress', 'pending_info', 'resolved', 'closed', 'reopened'] },
      { key: 'severity', type: 'select', required: true, default: 'medium', options: PRIORITY, inTable: true },
      { key: 'priority', type: 'select', required: true, default: 'medium', options: PRIORITY },
      { key: 'blocker', type: 'bool', inTable: true },
      { key: 'category', type: 'select',
        options: ['data', 'integration', 'process', 'technical', 'functional', 'infrastructure', 'vendor', 'security',
          'authorization', 'performance'] },
      { key: 'impact_area', type: 'select', options: IMPACT_AREA },
      { key: 'workstream_id', type: 'workstream' },
      { key: 'environment', type: 'select', options: ['development', 'qa', 'pre_production', 'production'] },
      { key: 'reported_by_user_id', type: 'user', required: true },
      { key: 'reported_date', type: 'date' },
      { key: 'assignee_user_id', type: 'user', inTable: true },
      { key: 'target_date', type: 'date', inTable: true },
      { key: 'task_id', type: 'task' },
      { key: 'source_risk_id', type: 'risk' },
      { key: 'resolution', type: 'longtext', wide: true, showWhen: { field: 'status', in: ['resolved', 'closed'] } },
      { key: 'resolution_date', type: 'date', showWhen: { field: 'status', in: ['resolved', 'closed'] } },
      { key: 'root_cause', type: 'longtext', wide: true, showWhen: { field: 'status', in: ['resolved', 'closed'] } },
      { key: 'workaround', type: 'longtext', wide: true },
    ],
  },
  action: {
    key: 'action',
    table: 'action_item',
    recordType: 'ACT',
    module: 'actions',
    perms: { create: 'action.create', edit: 'action.edit', delete: 'issue.delete' },
    title: 'description',
    groupBy: 'status',
    fields: [
      { key: 'description', type: 'text', required: true, inTable: true, wide: true },
      { key: 'assignee_user_id', type: 'user', required: true, inTable: true },
      { key: 'due_date', type: 'date', required: true, inTable: true },
      { key: 'priority', type: 'select', required: true, default: 'medium', options: PRIORITY, inTable: true },
      { key: 'status', type: 'select', required: true, default: 'open', inTable: true,
        options: ['open', 'in_progress', 'completed', 'cancelled'] },
      { key: 'task_id', type: 'task' },
      { key: 'meeting_id', type: 'meeting' },
      { key: 'resolution_notes', type: 'longtext', wide: true },
    ],
  },
  decision: {
    key: 'decision',
    table: 'decision',
    recordType: 'DA',
    module: 'decisions',
    perms: { create: 'decision.create', edit: 'decision.edit', delete: 'issue.delete' },
    title: 'title',
    groupBy: 'status',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'description', type: 'longtext', required: true, wide: true },
      { key: 'category', type: 'select', required: true, inTable: true,
        options: ['architecture', 'configuration', 'custom_development', 'integration', 'data_model', 'security',
          'authorization', 'process_design', 'org_structure', 'reporting', 'other'] },
      { key: 'status', type: 'select', required: true, default: 'proposed', inTable: true,
        options: ['proposed', 'under_review', 'approved', 'rejected', 'deferred', 'superseded'] },
      { key: 'workstream_id', type: 'workstream' },
      { key: 'decision_date', type: 'date', inTable: true },
      { key: 'decided_by_user_id', type: 'user', inTable: true },
      { key: 'meeting_id', type: 'meeting' },
      { key: 'rationale', type: 'longtext', wide: true },
      { key: 'alternatives', type: 'longtext', wide: true },
      { key: 'impact_assessment', type: 'longtext', wide: true },
      { key: 'superseded_by_id', type: 'decision', showWhen: { field: 'status', in: ['superseded'] } },
    ],
  },
  meeting: {
    key: 'meeting',
    table: 'meeting',
    recordType: 'MTG',
    module: 'meetings',
    perms: { create: 'meeting.edit', edit: 'meeting.edit', delete: 'issue.delete' },
    title: 'title',
    groupBy: 'status',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'meeting_type', type: 'select', required: true, inTable: true,
        options: ['steering_committee', 'design_authority', 'workstream_sync', 'daily_standup', 'cutover_planning',
          'vendor_review', 'escalation', 'ad_hoc'] },
      { key: 'status', type: 'select', required: true, default: 'draft', inTable: true,
        options: ['draft', 'circulated', 'approved'] },
      { key: 'meeting_date', type: 'date', required: true, inTable: true },
      { key: 'start_time', type: 'text' },
      { key: 'duration_min', type: 'number', min: 0, max: 1440 },
      { key: 'location', type: 'text' },
      { key: 'next_meeting', type: 'date' },
      { key: 'attendees', type: 'longtext', wide: true },
      { key: 'agenda', type: 'longtext', wide: true },
      { key: 'minutes', type: 'longtext', wide: true },
    ],
  },
  lesson: {
    key: 'lesson',
    table: 'lesson',
    recordType: 'LL',
    module: 'lessons',
    perms: { create: 'lesson.add', edit: 'lesson.add', delete: 'issue.delete' },
    title: 'title',
    groupBy: 'category',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'description', type: 'longtext', required: true, wide: true },
      { key: 'category', type: 'select', required: true, inTable: true,
        options: ['went_well', 'went_wrong', 'improvement', 'recommendation'] },
      { key: 'phase_id', type: 'phase', required: true, inTable: true },
      { key: 'impact_area', type: 'select', required: true, inTable: true,
        options: ['process', 'technical', 'people', 'tools', 'governance', 'vendor', 'timeline', 'budget'] },
      { key: 'workstream_id', type: 'workstream' },
      { key: 'contributor_user_id', type: 'user', inTable: true },
      { key: 'risk_id', type: 'risk' },
      { key: 'issue_id', type: 'issue' },
    ],
  },
  scope: {
    key: 'scope',
    table: 'scope_item',
    recordType: 'SC',
    module: 'scope',
    perms: { create: 'scope.edit', edit: 'scope.edit', delete: 'scope.edit' },
    title: 'title',
    groupBy: 'category',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'detail', type: 'longtext', wide: true },
      { key: 'category', type: 'select', required: true, default: 'in_scope', inTable: true,
        options: ['in_scope', 'out_of_scope', 'assumption', 'constraint', 'dependency'] },
      { key: 'priority', type: 'select', required: true, default: 'must_have', inTable: true,
        options: ['must_have', 'should_have', 'nice_to_have'] },
      { key: 'status', type: 'select', required: true, default: 'pending_review', inTable: true,
        options: ['pending_review', 'approved', 'deferred', 'removed'] },
      { key: 'workstream_id', type: 'workstream', inTable: true },
      { key: 'domain', type: 'text' },
      { key: 'in_baseline', type: 'bool', inTable: true },
    ],
  },
  change: {
    key: 'change',
    table: 'change_request',
    recordType: 'CR',
    module: 'changes',
    perms: { create: 'change.create', edit: 'change.create', delete: 'change.approve' },
    secret: { permission: 'budget.view', fields: ['budget_impact'] },
    title: 'title',
    groupBy: 'status',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'description', type: 'longtext', required: true, wide: true },
      { key: 'change_type', type: 'select', required: true, inTable: true,
        options: ['scope_addition', 'scope_removal', 'scope_modification', 'timeline', 'budget', 'resource'] },
      { key: 'priority', type: 'select', required: true, default: 'medium', options: PRIORITY, inTable: true },
      { key: 'status', type: 'select', required: true, default: 'draft', inTable: true,
        options: ['draft', 'submitted', 'under_review', 'approved', 'rejected', 'deferred', 'implemented'] },
      { key: 'budget_impact', type: 'decimal', min: -1e12, max: 1e12, inTable: true },
      { key: 'timeline_impact_days', type: 'number', min: -3650, max: 3650, inTable: true },
      { key: 'impact_description', type: 'longtext', wide: true },
      { key: 'requested_by_user_id', type: 'user', required: true },
      { key: 'requested_date', type: 'date' },
      { key: 'workstream_id', type: 'workstream' },
      { key: 'decision_id', type: 'decision' },
      { key: 'scope_item_id', type: 'scope' },
      { key: 'task_id', type: 'task' },
    ],
  },
  build: {
    key: 'build',
    table: 'build_object',
    recordType: 'WR',
    module: 'build',
    perms: {
      create: 'build.create',
      edit: 'build.edit_any',
      delete: 'build.delete',
      editOwn: { permission: 'build.edit_own', ownerFields: ['functional_owner_user_id', 'technical_owner_user_id'] },
    },
    title: 'title',
    groupBy: 'object_type',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'object_type', type: 'select', required: true, inTable: true,
        options: ['workflow', 'report', 'interface', 'conversion', 'enhancement', 'form'] },
      { key: 'workstream_id', type: 'workstream', required: true, inTable: true },
      { key: 'complexity', type: 'select', required: true, default: 'medium', options: ['low', 'medium', 'high'], inTable: true },
      { key: 'priority', type: 'select', required: true, default: 'medium', options: PRIORITY },
      { key: 'functional_owner_user_id', type: 'user', inTable: true },
      { key: 'technical_owner_user_id', type: 'user', inTable: true },
      { key: 'task_id', type: 'task' },
      { key: 'fs_document_id', type: 'document' },
      { key: 'ts_document_id', type: 'document' },
      ...(['fs', 'ts', 'dev', 'ut', 'it', 'uat'] as const).map((s): FieldDef => ({
        key: `${s}_status`, type: 'select', required: true, default: 'not_started', options: STAGE_STATUS,
      })),
      { key: 'transport_dev', type: 'text' },
      { key: 'transport_qa', type: 'text' },
      { key: 'transport_prod', type: 'text' },
      { key: 'notes', type: 'longtext', wide: true },
    ],
  },
  document: {
    key: 'document',
    table: 'document',
    recordType: 'DOC',
    module: 'documents',
    perms: { create: 'document.upload', edit: 'document.edit', delete: 'document.delete' },
    title: 'title',
    groupBy: 'doc_type',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'doc_type', type: 'select', required: true, inTable: true, options: DOC_TYPES },
      { key: 'status', type: 'select', required: true, default: 'draft', inTable: true,
        options: ['draft', 'in_review', 'approved', 'superseded', 'archived'] },
      { key: 'workstream_id', type: 'workstream' },
      { key: 'phase_id', type: 'phase' },
      { key: 'author_user_id', type: 'user', inTable: true },
      { key: 'reviewer_user_id', type: 'user' },
      { key: 'task_id', type: 'task' },
      { key: 'notes', type: 'longtext', wide: true },
    ],
  },
  dependency: {
    key: 'dependency',
    table: 'task_dependency',
    recordType: null,
    module: 'dependencies',
    perms: { create: 'task.edit', edit: 'task.edit', delete: 'task.edit' },
    title: 'predecessor_id',
    groupBy: 'dep_type',
    fields: [
      { key: 'predecessor_id', type: 'task', required: true, inTable: true },
      { key: 'successor_id', type: 'task', required: true, inTable: true },
      { key: 'dep_type', type: 'select', required: true, default: 'fs', options: ['fs', 'ss', 'ff', 'sf'], inTable: true },
      { key: 'lag_days', type: 'number', required: true, default: '0', min: -365, max: 365, inTable: true },
      { key: 'notes', type: 'longtext', wide: true },
    ],
  },
  conversion_run: {
    key: 'conversion_run',
    table: 'conversion_run',
    recordType: 'RUN',
    module: 'conversion_runs',
    perms: { create: 'conversion.edit', edit: 'conversion.edit', delete: 'conversion.edit' },
    title: 'title',
    groupBy: 'run_type',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'run_type', type: 'select', required: true, inTable: true,
        options: ['sandbox', 'development', 'quality', 'dress_rehearsal', 'production'] },
      { key: 'system_name', type: 'text', inTable: true },
      { key: 'status', type: 'select', required: true, default: 'planned', inTable: true,
        options: ['planned', 'in_progress', 'successful', 'successful_with_issues', 'failed', 'cancelled'] },
      { key: 'planned_date', type: 'date', inTable: true },
      { key: 'actual_date', type: 'date' },
      { key: 'planned_downtime_hours', type: 'decimal', min: 0, max: 10000, inTable: true },
      { key: 'actual_downtime_hours', type: 'decimal', min: 0, max: 10000, inTable: true },
      { key: 'owner_user_id', type: 'user' },
      { key: 'notes', type: 'longtext', wide: true },
    ],
  },
  simplification_item: {
    key: 'simplification_item',
    table: 'simplification_item',
    recordType: 'SI',
    module: 'simplification_items',
    perms: { create: 'conversion.edit', edit: 'conversion.edit', delete: 'conversion.edit' },
    title: 'title',
    groupBy: 'status',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'reference', type: 'text', inTable: true },
      { key: 'workstream_id', type: 'workstream', inTable: true },
      { key: 'relevance', type: 'select', required: true, default: 'to_check', inTable: true,
        options: ['to_check', 'relevant', 'not_relevant'] },
      { key: 'status', type: 'select', required: true, default: 'open', inTable: true, options: WORK_STATUS },
      { key: 'required_action', type: 'longtext', wide: true },
      { key: 'owner_user_id', type: 'user', inTable: true },
      { key: 'target_date', type: 'date', inTable: true },
    ],
  },
  custom_code_item: {
    key: 'custom_code_item',
    table: 'custom_code_item',
    recordType: 'CC',
    module: 'custom_code',
    perms: { create: 'conversion.edit', edit: 'conversion.edit', delete: 'conversion.edit' },
    title: 'title',
    groupBy: 'status',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'code_type', type: 'text', inTable: true },
      { key: 'workstream_id', type: 'workstream' },
      { key: 'finding', type: 'longtext', wide: true },
      { key: 'remediation', type: 'select', required: true, default: 'to_decide', inTable: true,
        options: ['to_decide', 'adapt', 'replace_with_standard', 'retire', 'no_action'] },
      { key: 'status', type: 'select', required: true, default: 'open', inTable: true, options: WORK_STATUS },
      { key: 'effort_days', type: 'number', min: 0, max: 10000, inTable: true },
      { key: 'owner_user_id', type: 'user', inTable: true },
      { key: 'target_date', type: 'date', inTable: true },
    ],
  },
  budget_line: {
    key: 'budget_line',
    table: 'budget_line',
    recordType: 'BL',
    module: 'budget',
    perms: { create: 'budget.edit', edit: 'budget.edit', delete: 'budget.edit', view: 'budget.view' },
    title: 'description',
    groupBy: 'category',
    fields: [
      { key: 'description', type: 'text', required: true, inTable: true, wide: true },
      { key: 'category', type: 'select', required: true, options: BUDGET_CATEGORIES, inTable: true },
      { key: 'planned_amount', type: 'decimal', required: true, min: 0, max: 1e12, inTable: true },
      { key: 'workstream_id', type: 'workstream', inTable: true },
      { key: 'notes', type: 'longtext', wide: true },
    ],
  },
  cost: {
    key: 'cost',
    table: 'cost_entry',
    recordType: 'COST',
    module: 'costs',
    perms: { create: 'cost.add', edit: 'budget.edit', delete: 'budget.edit', view: 'budget.view' },
    title: 'description',
    groupBy: 'category',
    fields: [
      { key: 'amount', type: 'decimal', required: true, min: -1e12, max: 1e12, inTable: true },
      { key: 'cost_date', type: 'date', required: true, inTable: true },
      { key: 'category', type: 'select', required: true, options: BUDGET_CATEGORIES, inTable: true },
      { key: 'description', type: 'text', required: true, inTable: true, wide: true },
      { key: 'booked_as', type: 'select', required: true, default: 'other', options: ['other', 'payroll', 'contractor'], inTable: true },
      { key: 'contract_id', type: 'contract', showWhen: { field: 'booked_as', in: ['other'] } },
      { key: 'budgeted', type: 'bool', default: 'true' },
      { key: 'vendor', type: 'text', inTable: true },
      { key: 'invoice_reference', type: 'text' },
      { key: 'workstream_id', type: 'workstream' },
      { key: 'change_request_id', type: 'change' },
      { key: 'task_id', type: 'task' },
      { key: 'approved_by_user_id', type: 'user' },
      { key: 'notes', type: 'longtext', wide: true },
    ],
  },
  resource: {
    key: 'resource',
    table: 'resource',
    recordType: 'RES',
    module: 'resources',
    perms: { create: 'budget.edit', edit: 'budget.edit', delete: 'budget.edit' },
    secret: { permission: 'budget.view', fields: ['annual_cost', 'day_rate'] },
    title: 'name',
    groupBy: 'kind',
    fields: [
      { key: 'name', type: 'text', required: true, inTable: true, wide: true },
      { key: 'role_title', type: 'text', required: true, inTable: true },
      { key: 'kind', type: 'select', required: true, default: 'payroll', options: ['payroll', 'contractor', 'contract_team'], inTable: true },
      { key: 'status', type: 'select', required: true, default: 'active', inTable: true,
        options: ['active', 'onboarding', 'on_leave', 'rolled_off'] },
      { key: 'workstream_id', type: 'workstream', inTable: true },
      { key: 'organisation', type: 'text' },
      { key: 'email', type: 'text' },
      { key: 'start_date', type: 'date', inTable: true },
      { key: 'end_date', type: 'date', inTable: true },
      { key: 'cost_category', type: 'select', options: BUDGET_CATEGORIES, showWhen: { field: 'kind', in: ['payroll', 'contractor'] } },
      { key: 'annual_cost', type: 'decimal', min: 0, max: 1e10, showWhen: { field: 'kind', in: ['payroll'] } },
      { key: 'day_rate', type: 'decimal', min: 0, max: 1e7, showWhen: { field: 'kind', in: ['payroll', 'contractor'] } },
      { key: 'fte_pct', type: 'number', min: 1, max: 100, default: '100', showWhen: { field: 'kind', in: ['payroll'] } },
      { key: 'planned_days', type: 'number', min: 0, max: 5000, showWhen: { field: 'kind', in: ['contractor'] } },
      { key: 'agency', type: 'text', showWhen: { field: 'kind', in: ['contractor'] } },
    ],
  },
  contract: {
    key: 'contract',
    table: 'contract',
    recordType: 'CON',
    module: 'contracts',
    perms: { create: 'budget.edit', edit: 'budget.edit', delete: 'budget.edit', view: 'budget.view' },
    title: 'vendor',
    groupBy: 'status',
    fields: [
      { key: 'vendor', type: 'text', required: true, inTable: true, wide: true },
      { key: 'contract_value', type: 'decimal', required: true, min: 0, max: 1e12, inTable: true },
      { key: 'status', type: 'select', required: true, default: 'draft', options: ['draft', 'active', 'completed', 'terminated'], inTable: true },
      { key: 'reference', type: 'text', inTable: true },
      { key: 'budget_category', type: 'select', options: BUDGET_CATEGORIES, inTable: true },
      { key: 'owner_user_id', type: 'user' },
      { key: 'start_date', type: 'date' },
      { key: 'end_date', type: 'date' },
      { key: 'scope_text', type: 'longtext', wide: true },
      { key: 'notes', type: 'longtext', wide: true },
    ],
  },
  payment: {
    key: 'payment',
    table: 'payment_milestone',
    recordType: 'PAY',
    module: 'contracts',
    perms: { create: 'budget.edit', edit: 'budget.edit', delete: 'budget.edit', view: 'budget.view' },
    title: 'name',
    groupBy: 'contract_id',
    fields: [
      { key: 'name', type: 'text', required: true, inTable: true, wide: true },
      { key: 'contract_id', type: 'contract', required: true },
      { key: 'amount', type: 'decimal', required: true, min: 0, max: 1e12, inTable: true },
      { key: 'due_date', type: 'date', required: true, inTable: true },
      { key: 'status', type: 'select', required: true, default: 'planned', options: ['planned', 'invoiced', 'paid'], inTable: true },
      { key: 'paid_on', type: 'date', inTable: true, showWhen: { field: 'status', in: ['paid'] } },
    ],
  },
  scenario: {
    key: 'scenario',
    table: 'test_scenario',
    recordType: 'TS',
    module: 'testing',
    perms: { create: 'test.create', edit: 'test.create', delete: 'test.delete' },
    title: 'title',
    groupBy: 'cycle',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'cycle', type: 'select', required: true, inTable: true, options: TEST_CYCLES },
      { key: 'business_process', type: 'text', inTable: true },
      { key: 'workstream_id', type: 'workstream' },
      { key: 'owner_user_id', type: 'user', inTable: true },
      { key: 'priority', type: 'select', required: true, default: 'medium', options: PRIORITY },
      { key: 'description', type: 'longtext', wide: true },
      { key: 'notes', type: 'longtext', wide: true },
    ],
  },
  test_case: {
    key: 'test_case',
    table: 'test_case',
    recordType: 'TC',
    module: 'testing',
    perms: {
      create: 'test.create',
      edit: 'test.create',
      delete: 'test.delete',
      // A tester records the result of the cases assigned to them.
      editOwn: { permission: 'test.execute', ownerFields: ['tester_user_id'] },
    },
    title: 'title',
    groupBy: 'scenario_id',
    fields: [
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'scenario_id', type: 'scenario', required: true },
      { key: 'status', type: 'select', required: true, default: 'not_executed', inTable: true,
        options: ['not_executed', 'in_progress', 'passed', 'failed', 'blocked', 'deferred'] },
      { key: 'priority', type: 'select', required: true, default: 'medium', options: PRIORITY, inTable: true },
      { key: 'tester_user_id', type: 'user', inTable: true },
      { key: 'build_object_id', type: 'build', inTable: true },
      { key: 'preconditions', type: 'longtext', wide: true },
      { key: 'steps', type: 'longtext', required: true, wide: true },
      { key: 'expected_result', type: 'longtext', required: true, wide: true },
      { key: 'actual_result', type: 'longtext', wide: true },
      { key: 'execution_date', type: 'date', inTable: true },
      { key: 'defect_description', type: 'longtext', wide: true, showWhen: { field: 'status', in: ['failed'] } },
    ],
  },
  cutover: {
    key: 'cutover',
    table: 'cutover_activity',
    recordType: 'CUT',
    module: 'cutover',
    perms: { create: 'cutover.edit', edit: 'cutover.edit', delete: 'cutover.delete' },
    title: 'title',
    groupBy: 'category',
    fields: [
      { key: 'sequence', type: 'number', required: true, min: 1, max: 9999, inTable: true },
      { key: 'title', type: 'text', required: true, inTable: true, wide: true },
      { key: 'category', type: 'select', required: true, inTable: false,
        options: ['pre_cutover', 'technical_cutover', 'data_load', 'validation', 'go_no_go', 'post_go_live'] },
      { key: 'status', type: 'select', required: true, default: 'not_started', inTable: true,
        options: ['not_started', 'in_progress', 'completed', 'delayed', 'skipped', 'blocked'] },
      { key: 'planned_start', type: 'datetime', required: true, inTable: true },
      { key: 'planned_end', type: 'datetime', required: true, inTable: true },
      { key: 'actual_start', type: 'datetime' },
      { key: 'actual_end', type: 'datetime', inTable: true },
      { key: 'owner_user_id', type: 'user', inTable: true },
      { key: 'backup_owner_user_id', type: 'user' },
      { key: 'predecessor_id', type: 'activity' },
      { key: 'is_checkpoint', type: 'bool' },
      { key: 'signoff_by_user_id', type: 'user', showWhen: { field: 'is_checkpoint', in: ['true'] } },
      { key: 'description', type: 'longtext', wide: true },
    ],
  },
  migration_object: {
    key: 'migration_object',
    table: 'migration_object',
    recordType: 'MO',
    module: 'migration',
    perms: { create: 'migration.edit', edit: 'migration.edit', delete: 'migration.edit' },
    title: 'name',
    groupBy: 'status',
    fields: [
      { key: 'name', type: 'text', required: true, inTable: true, wide: true },
      { key: 'reference', type: 'text' },
      { key: 'status', type: 'select', required: true, default: 'not_started', inTable: true,
        options: ['not_started', 'mapping', 'build', 'testing', 'ready', 'loaded', 'blocked'] },
      { key: 'complexity', type: 'select', required: true, default: 'medium', options: ['low', 'medium', 'high'], inTable: true },
      { key: 'owner_user_id', type: 'user', inTable: true },
      { key: 'source_system', type: 'text', inTable: true },
      { key: 'target_object', type: 'text' },
      { key: 'record_volume', type: 'number', min: 0, max: 1e12, inTable: true },
      { key: 'error_target_pct', type: 'decimal', required: true, default: '2', min: 0, max: 100, inTable: true },
      { key: 'notes', type: 'longtext', wide: true },
    ],
  },
  migration_load: {
    key: 'migration_load',
    table: 'migration_load',
    recordType: 'ML',
    module: 'migration',
    perms: { create: 'migration.edit', edit: 'migration.edit', delete: 'migration.edit' },
    title: 'cycle',
    groupBy: 'cycle',
    fields: [
      { key: 'object_id', type: 'migration_object', required: true, inTable: true },
      { key: 'cycle', type: 'select', required: true, options: ['mock_1', 'mock_2', 'mock_3', 'dress_rehearsal', 'cutover_load'] },
      { key: 'status', type: 'select', required: true, default: 'planned', options: ['planned', 'in_progress', 'completed', 'failed'], inTable: true },
      { key: 'planned_date', type: 'date', inTable: true },
      { key: 'actual_date', type: 'date', inTable: true },
      { key: 'extracted', type: 'number', min: 0, max: 1e12, inTable: true },
      { key: 'loaded', type: 'number', min: 0, max: 1e12, inTable: true },
      { key: 'rejected', type: 'number', min: 0, max: 1e12, inTable: true },
      { key: 'notes', type: 'longtext', wide: true },
    ],
  },
  course: {
    key: 'course',
    table: 'training_course',
    recordType: 'TRN',
    module: 'training',
    perms: { create: 'training.edit', edit: 'training.edit', delete: 'training.edit' },
    title: 'name',
    groupBy: 'status',
    fields: [
      { key: 'name', type: 'text', required: true, inTable: true, wide: true },
      { key: 'reference', type: 'text' },
      { key: 'audience_text', type: 'text', inTable: true },
      { key: 'mode', type: 'select', required: true, default: 'classroom', inTable: true,
        options: ['classroom', 'virtual', 'e_learning', 'blended', 'on_the_job'] },
      { key: 'duration_hours', type: 'decimal', min: 0, max: 1000, inTable: true },
      { key: 'status', type: 'select', required: true, default: 'planned', inTable: true,
        options: ['planned', 'in_design', 'ready', 'in_delivery', 'completed', 'cancelled'] },
      { key: 'owner_user_id', type: 'user', inTable: true },
      { key: 'workstream_id', type: 'workstream' },
      { key: 'notes', type: 'longtext', wide: true },
    ],
  },
  audience: {
    key: 'audience',
    table: 'training_audience',
    recordType: 'AUD',
    module: 'training',
    perms: { create: 'training.edit', edit: 'training.edit', delete: 'training.edit' },
    title: 'name',
    groupBy: 'course_id',
    fields: [
      { key: 'name', type: 'text', required: true, inTable: true, wide: true },
      { key: 'course_id', type: 'course' },
      { key: 'people_to_train', type: 'number', required: true, min: 0, max: 1e6, inTable: true },
      { key: 'trained', type: 'number', required: true, default: '0', min: 0, max: 1e6, inTable: true },
    ],
  },
  session: {
    key: 'session',
    table: 'training_session',
    recordType: 'SES',
    module: 'training',
    perms: { create: 'training.edit', edit: 'training.edit', delete: 'training.edit' },
    title: 'session_start',
    groupBy: 'course_id',
    fields: [
      { key: 'course_id', type: 'course', required: true },
      { key: 'session_start', type: 'datetime', required: true, inTable: true },
      { key: 'status', type: 'select', required: true, default: 'scheduled', options: ['scheduled', 'completed', 'cancelled'], inTable: true },
      { key: 'location', type: 'text', inTable: true },
      { key: 'is_virtual', type: 'bool' },
      { key: 'trainer_user_id', type: 'user', inTable: true },
      { key: 'capacity', type: 'number', min: 0, max: 100000, inTable: true },
      { key: 'attended', type: 'number', min: 0, max: 100000, inTable: true },
    ],
  },
  wave: {
    key: 'wave',
    table: 'rollout_wave',
    recordType: 'WAVE',
    module: 'waves',
    perms: { create: 'project.edit', edit: 'project.edit', delete: 'project.edit' },
    title: 'name',
    groupBy: 'status',
    fields: [
      { key: 'name', type: 'text', required: true, inTable: true, wide: true },
      { key: 'status', type: 'select', required: true, default: 'planned', inTable: true,
        options: ['planned', 'in_progress', 'live', 'completed', 'cancelled'] },
      { key: 'go_live_date', type: 'date', inTable: true },
      { key: 'owner_user_id', type: 'user', inTable: true },
      { key: 'scope_text', type: 'longtext', wide: true },
      { key: 'notes', type: 'longtext', wide: true },
    ],
  },
  service_level: {
    key: 'service_level',
    table: 'service_level',
    recordType: 'SLA',
    module: 'service_levels',
    perms: { create: 'project.edit', edit: 'project.edit', delete: 'project.edit' },
    title: 'measure',
    groupBy: 'period',
    fields: [
      { key: 'measure', type: 'text', required: true, inTable: true, wide: true },
      { key: 'period', type: 'text', required: true, inTable: true },
      { key: 'target_value', type: 'decimal', required: true, min: 0, max: 1e9, inTable: true },
      { key: 'actual_value', type: 'decimal', min: 0, max: 1e9, inTable: true },
      { key: 'unit', type: 'text', inTable: true },
      { key: 'higher_is_better', type: 'bool', default: 'true' },
      { key: 'owner_user_id', type: 'user' },
      { key: 'notes', type: 'longtext', wide: true },
    ],
  },
};

/** Which register a project module tab shows. */
export const REGISTER_BY_MODULE: Record<string, string> = {};
// Where two registers share a tab, the first one defined is the tab's main register.
for (const r of Object.values(REGISTERS)) REGISTER_BY_MODULE[r.module] ??= r.key;

export type RecordRow = Record<string, unknown> & { id: string; record_no: string | null };

export interface Lookups {
  user: { id: string; name: string }[];
  phase: { id: string; name: string }[];
  workstream: { id: string; name: string }[];
  task: { id: string; name: string }[];
  meeting: { id: string; name: string }[];
  risk: { id: string; name: string }[];
  issue: { id: string; name: string }[];
  decision: { id: string; name: string }[];
  document: { id: string; name: string }[];
  scope: { id: string; name: string }[];
  contract: { id: string; name: string }[];
  change: { id: string; name: string }[];
  scenario: { id: string; name: string }[];
  build: { id: string; name: string }[];
  activity: { id: string; name: string }[];
  migration_object: { id: string; name: string }[];
  course: { id: string; name: string }[];
}

export const REF_TYPES = ['user', 'workstream', 'phase', 'task', 'meeting', 'risk', 'issue', 'decision', 'document', 'scope', 'contract', 'change',
  'scenario', 'build', 'activity', 'migration_object', 'course'] as const;
export function isRef(type: FieldType): type is (typeof REF_TYPES)[number] {
  return (REF_TYPES as readonly string[]).includes(type);
}
