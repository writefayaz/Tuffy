'use client';

import { Bar, Button, Dialog, MessageStrip, Option, Select } from '@ui5/webcomponents-react';
import { useMemo, useRef, useState } from 'react';
import type { Result } from '@/app/actions';
import { ErrorStrip, Field, useAction } from '@/components/ui';
import { t } from '@/i18n';
import { downloadFile, XLSX_TYPE } from '@/lib/download';
import { PlanFileError, readPlanFile, type Sheet } from '@/lib/planFile';
import { guessColumns, MAX_SHEET_ROWS, type ColumnMapping, type ColumnSpec, type SheetRow } from '@/lib/sheetImport';
import { writeXlsx, type Cell } from '@/lib/xlsx';

const PREVIEW_ROWS = 200;
/** Server actions accept 8 MB; stay well under it. */
const MAX_PAYLOAD_CHARS = 6_000_000;

/**
 * Imports rows from an Excel or CSV file: choose the file, check which column feeds which
 * field, read the preview. Used for test cases and cutover activities; the plan has its own.
 * The file is read in the browser; only checked rows are sent, and the server checks them again.
 */
export function SheetImport<T>({
  title,
  columns,
  build,
  preview,
  template,
  send,
  onClose,
  onDone,
}: {
  title: string;
  columns: ColumnSpec[];
  /** Turns the file's table into checked rows. */
  build: (sheet: Sheet, mapping: ColumnMapping) => SheetRow[];
  /** The columns of the preview table: a heading and how to show a row's value. */
  preview: { label: string; show: (row: SheetRow) => string }[];
  /** A starter file people can download and fill in. */
  template: { name: string; rows: Cell[][] };
  send: (rows: Record<string, unknown>[], source: string) => Promise<Result<T>>;
  onClose: () => void;
  onDone: (result: T) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; sheet: Sheet } | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const { run, error, setError, pending } = useAction();

  const rows = useMemo(() => (file && mapping ? build(file.sheet, mapping) : []), [file, mapping, build]);
  const ready = rows.filter((r) => r.errors.length === 0);
  const skipped = rows.length - ready.length;
  const noted = ready.filter((r) => r.warnings.length > 0).length;
  const tooMany = ready.length > MAX_SHEET_ROWS;

  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    setError(null);
    try {
      const sheet = readPlanFile(new Uint8Array(await chosen.arrayBuffer()));
      // MS Project files are plans, not test cases or runbooks.
      if (sheet.format === 'msproject') throw new PlanFileError('import.fileUnknownSheet');
      setFile({ name: chosen.name, sheet });
      setMapping(guessColumns(sheet.headers, columns));
    } catch (err) {
      setFile(null);
      setError(t(err instanceof PlanFileError ? err.key : 'import.fileUnknownSheet'));
    }
  }

  function submit() {
    const payload = ready.map((r) => r.values);
    if (JSON.stringify(payload).length > MAX_PAYLOAD_CHARS) return setError(t('import.fileTooBig'));
    run(() => send(payload, file!.name), onDone);
  }

  return (
    <Dialog
      open
      headerText={title}
      onClose={onClose}
      style={{ width: 'min(72rem, 96vw)' }}
      footer={
        <Bar
          design="Footer"
          endContent={
            <>
              {file ? (
                <Button design="Emphasized" disabled={ready.length === 0 || tooMany || pending} onClick={submit}>
                  {t('import.importRows', { n: ready.length })}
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
          accept=".csv,.txt,.xlsx"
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
          <Button design="Transparent" onClick={() => downloadFile(template.name, writeXlsx(title, template.rows), XLSX_TYPE)}>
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
            <span>{t('import.sheetFormats')}</span>
            <span>{t('import.sheetHint')}</span>
          </div>
        ) : (
          <>
            <div>
              <h3 className="import-heading">{t('import.columns')}</h3>
              <p className="small muted">{t('import.sheetColumnsHint')}</p>
              <div className="form import-columns">
                {columns.map((c) => (
                  <Field key={c.key} label={t(c.label)} required={c.required}>
                    <Select
                      accessibleName={t(c.label)}
                      value={mapping[c.key] === null ? '' : String(mapping[c.key])}
                      onChange={(e) => {
                        const v = e.detail.selectedOption.value ?? '';
                        setMapping({ ...mapping, [c.key]: v === '' ? null : Number(v) });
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
                ? t('error.importTooMany', { n: MAX_SHEET_ROWS })
                : [t('import.rowsReady', { n: ready.length }), skipped > 0 ? t('import.skipped', { n: skipped }) : '', noted > 0 ? t('import.rowsNoted', { n: noted }) : '']
                    .filter(Boolean)
                    .join(' ')}
            </MessageStrip>

            <div className="reg-wrap import-preview">
              <table className="reg reg-static">
                <thead>
                  <tr>
                    <th>{t('import.row')}</th>
                    {preview.map((p) => (
                      <th key={p.label}>{p.label}</th>
                    ))}
                    <th>{t('import.notes')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, PREVIEW_ROWS).map((r) => (
                    <tr key={r.line} className={r.errors.length > 0 ? 'import-skip' : undefined}>
                      <td>{r.line}</td>
                      {preview.map((p, i) => (
                        <td key={p.label} className={i === 0 ? 'reg-title' : undefined}>
                          {p.show(r)}
                        </td>
                      ))}
                      <td className="small">
                        {r.errors.length > 0 ? (
                          <strong className="import-error">{t('import.leftOut', { why: r.errors.map((n) => t(n.key, n.vars)).join(' ') })}</strong>
                        ) : (
                          r.warnings.map((n) => t(n.key, n.vars)).join(' ')
                        )}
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
