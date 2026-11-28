'use client';

import { Bar, Button, CheckBox, Dialog, MessageStrip, Option, Select } from '@ui5/webcomponents-react';
import { useMemo, useRef, useState } from 'react';
import { importPlanAction } from '@/app/actions';
import { ConfirmButton, ErrorStrip, Field, useAction } from '@/components/ui';
import { formatDate, t } from '@/i18n';
import { downloadFile, XLSX_TYPE } from '@/lib/download';
import { PlanFileError, readPlanFile, type Sheet } from '@/lib/planFile';
import { buildRows, guessMapping, IMPORT_FIELDS, MAX_IMPORT_ROWS, type ImportField, type Mapping, type Note } from '@/lib/planImport';
import type { Lookups } from '@/lib/registers';
import { writeXlsx } from '@/lib/xlsx';

/** The label of each import field: the same words the task form and the export use. */
const LABEL: Record<ImportField, string> = {
  name: 'field.name',
  description: 'field.description',
  phase: 'field.phase_id',
  workstream: 'field.workstream_id',
  status: 'field.status',
  priority: 'field.priority',
  start_date: 'field.start_date',
  end_date: 'field.end_date',
  progress: 'field.progress',
  assignee: 'field.assignee_user_id',
  is_milestone: 'field.is_milestone',
  milestone_type: 'field.milestone_type',
};
const PREVIEW_ROWS = 200;
/** Server actions accept 8 MB; stay well under it. */
const MAX_PAYLOAD_CHARS = 6_000_000;

const note = (n: Note) => t(n.key, n.vars);

/**
 * Imports tasks from a file in three moves: choose the file, check which column feeds
 * which field, read the preview. The file is read in the browser; only the checked rows
 * are sent, and the server checks them again.
 */
export function PlanImport({
  scope,
  lookups,
  today,
  taskCount,
  canReplace,
  onClose,
  onDone,
}: {
  scope: { orgId: string; projectId: string };
  lookups: Lookups;
  today: string;
  taskCount: number;
  canReplace: boolean;
  onClose: () => void;
  onDone: (result: { created: number; deleted: number }) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; sheet: Sheet } | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [replace, setReplace] = useState(false);
  const { run, error, setError, pending } = useAction();

  const rows = useMemo(() => (file && mapping ? buildRows(file.sheet, mapping, lookups) : []), [file, mapping, lookups]);
  const ready = rows.filter((r) => r.errors.length === 0);
  const skipped = rows.length - ready.length;
  const noted = ready.filter((r) => r.warnings.length > 0).length;
  const tooMany = ready.length > MAX_IMPORT_ROWS;
  const nameOf = (list: { id: string; name: string }[], id: unknown) => list.find((x) => x.id === id)?.name ?? '';

  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    setError(null);
    try {
      const sheet = readPlanFile(new Uint8Array(await chosen.arrayBuffer()));
      setFile({ name: chosen.name, sheet });
      setMapping(guessMapping(sheet.headers));
    } catch (err) {
      setFile(null);
      setError(t(err instanceof PlanFileError ? err.key : 'import.fileUnknown'));
    }
  }

  function template() {
    const head = IMPORT_FIELDS.map((f) => t(LABEL[f]));
    const phase = lookups.phase[0]?.name ?? '';
    const data = writeXlsx(t('module.plan'), [
      head,
      [t('import.sampleTask'), '', phase, '', t('opt.not_started'), t('opt.medium'), { date: today }, { date: today }, 0, '', '', ''],
      [t('import.sampleMilestone'), '', phase, '', t('opt.not_started'), t('opt.high'), { date: today }, { date: today }, 0, '', t('opt.true'), t('opt.other')],
    ]);
    downloadFile('tuffy-plan-template.xlsx', data, XLSX_TYPE);
  }

  function submit() {
    const payload = ready.map((r) => r.values);
    if (JSON.stringify(payload).length > MAX_PAYLOAD_CHARS) {
      setError(t('import.fileTooBig'));
      return;
    }
    run(() => importPlanAction(scope, { rows: payload, replace, source: file!.name }), onDone);
  }

  const canImport = ready.length > 0 && !tooMany && !pending;
  const importLabel = t('import.importN', { n: ready.length });

  return (
    <Dialog
      open
      headerText={t('import.title')}
      onClose={onClose}
      style={{ width: 'min(72rem, 96vw)' }}
      footer={
        <Bar
          design="Footer"
          endContent={
            <>
              {file && replace ? (
                <ConfirmButton
                  design="Negative"
                  label={importLabel}
                  confirmLabel={t('import.replaceConfirm', { n: taskCount })}
                  disabled={!canImport}
                  onConfirm={submit}
                />
              ) : file ? (
                <Button design="Emphasized" disabled={!canImport} onClick={submit}>
                  {importLabel}
                </Button>
              ) : null}
              <Button design="Transparent" onClick={onClose}>
                {t('app.cancel')}
              </Button>
            </>
          }
        />
      }
    >
      <div className="stack">
        <ErrorStrip error={error} />
        <input
          ref={input}
          type="file"
          accept=".csv,.txt,.xlsx,.xml"
          hidden
          aria-label={t('import.choose')}
          onChange={(e) => {
            void choose(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <div className="row">
          <Button design={file ? 'Default' : 'Emphasized'} onClick={() => input.current?.click()}>
            {file ? t('import.chooseOther') : t('import.choose')}
          </Button>
          <Button design="Transparent" onClick={template}>
            {t('import.template')}
          </Button>
          {file ? (
            <span className="small muted">
              {file.name} · {t(`import.format_${file.sheet.format}`)}
            </span>
          ) : null}
        </div>

        {!file || !mapping ? (
          <div className="small muted stack" style={{ gap: '0.25rem' }}>
            <span>{t('import.formats')}</span>
            <span>{t('import.formatsHint')}</span>
          </div>
        ) : (
          <>
            <div>
              <h3 className="import-heading">{t('import.columns')}</h3>
              <p className="small muted">{t('import.columnsHint')}</p>
              <div className="form import-columns">
                {IMPORT_FIELDS.map((f) => (
                  <Field key={f} label={t(LABEL[f])} required={f === 'name'}>
                    <Select
                      accessibleName={t(LABEL[f])}
                      value={mapping[f] === null ? '' : String(mapping[f])}
                      onChange={(e) => {
                        const v = e.detail.selectedOption.value ?? '';
                        setMapping({ ...mapping, [f]: v === '' ? null : Number(v) });
                      }}
                    >
                      <Option value="">{t('import.notInFile')}</Option>
                      {file.sheet.headers.map((h, i) => (
                        <Option key={i} value={String(i)}>
                          {h || t('import.columnN', { n: i + 1 })}
                        </Option>
                      ))}
                    </Select>
                  </Field>
                ))}
              </div>
            </div>

            <MessageStrip design={ready.length === 0 || tooMany ? 'Negative' : skipped > 0 ? 'Critical' : 'Positive'} hideCloseButton>
              {tooMany
                ? t('error.importTooMany', { n: MAX_IMPORT_ROWS })
                : [
                    t('import.ready', { n: ready.length }),
                    skipped > 0 ? t('import.skipped', { n: skipped }) : '',
                    noted > 0 ? t('import.noted', { n: noted }) : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
            </MessageStrip>

            {canReplace && taskCount > 0 ? (
              <div className="stack" style={{ gap: '0.25rem' }}>
                <CheckBox text={t('import.replace', { n: taskCount })} checked={replace} onChange={(e) => setReplace(e.target.checked)} />
                {replace ? (
                  <MessageStrip design="Critical" hideCloseButton>
                    {t('import.replaceHint')}
                  </MessageStrip>
                ) : null}
              </div>
            ) : null}

            <div className="reg-wrap import-preview">
              <table className="reg reg-static">
                <thead>
                  <tr>
                    <th>{t('import.row')}</th>
                    <th>{t('field.name')}</th>
                    <th>{t('field.phase_id')}</th>
                    <th>{t('field.start_date')}</th>
                    <th>{t('field.end_date')}</th>
                    <th>{t('field.status')}</th>
                    <th>{t('field.progress')}</th>
                    <th>{t('field.assignee_user_id')}</th>
                    <th>{t('import.notes')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, PREVIEW_ROWS).map((r) => (
                    <tr key={r.line} className={r.errors.length > 0 ? 'import-skip' : undefined}>
                      <td>{r.line}</td>
                      <td className="reg-title">
                        {String(r.values.name)}
                        {r.values.is_milestone ? <span className="small muted"> · {t('field.is_milestone')}</span> : null}
                      </td>
                      <td>{nameOf(lookups.phase, r.values.phase_id)}</td>
                      <td>{formatDate(r.values.start_date as string | null)}</td>
                      <td>{formatDate(r.values.end_date as string | null)}</td>
                      <td>{t(`opt.${r.values.status}`)}</td>
                      <td>{String(r.values.progress)}%</td>
                      <td>{nameOf(lookups.user, r.values.assignee_user_id)}</td>
                      <td className="small">
                        {r.errors.length > 0 ? <strong className="import-error">{t('import.leftOut', { why: r.errors.map(note).join(' ') })}</strong> : null}
                        {r.errors.length === 0 ? r.warnings.map(note).join(' ') : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > PREVIEW_ROWS ? <p className="small muted">{t('import.previewCut', { n: PREVIEW_ROWS, total: rows.length })}</p> : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
