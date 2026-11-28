// Turns a plan file (CSV, Excel or MS Project XML) into one plain table: a header row
// and rows of text. What the columns mean is decided later, in planImport.ts.
import { readXlsx, textOf, xmlParser } from './xlsx';

export interface Sheet {
  format: 'csv' | 'xlsx' | 'msproject';
  headers: string[];
  rows: string[][];
  /** Where each row sits in the file, for messages such as "row 14". */
  lines: number[];
}

/** A file we cannot read. `key` names the message to show. */
export class PlanFileError extends Error {
  constructor(public key: string) {
    super(key);
  }
}

export const MAX_FILE_BYTES = 10_000_000;

function decode(bytes: Uint8Array): string {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
  return new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(bytes).replace(/^﻿/, '');
}

/** Reads CSV text. The separator may be a comma, a semicolon or a tab. */
export function parseCsv(text: string): string[][] {
  const firstLine = text.slice(0, text.search(/\r|\n|$/)).replace(/"[^"]*"/g, '');
  const count = (ch: string) => firstLine.split(ch).length - 1;
  const sep = [',', ';', '\t'].reduce((best, ch) => (count(ch) > count(best) ? ch : best), ',');

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell]);
  return rows.map((r) => r.map((v) => v.trim()));
}

function fromTable(format: Sheet['format'], rows: string[][], lines: number[]): Sheet {
  const keep = rows.map((r, i) => ({ r, line: lines[i] })).filter((x) => x.r.some((v) => v !== ''));
  if (keep.length < 2) throw new PlanFileError('import.fileEmpty');
  const [head, ...rest] = keep;
  return { format, headers: head.r, rows: rest.map((x) => x.r), lines: rest.map((x) => x.line) };
}

type Node = Record<string, unknown>;

/**
 * Reads the XML that MS Project saves. Summary tasks are not imported as tasks; the
 * top-level summary above a task becomes its phase.
 */
export function parseMsProject(xml: string): Sheet {
  const project = xmlParser(['Task', 'Resource', 'Assignment']).parse(xml).Project as Node | undefined;
  const tasks = ((project?.Tasks as Node)?.Task ?? []) as Node[];
  if (!project || tasks.length === 0) throw new PlanFileError('import.fileEmpty');

  const resourceName = new Map<string, string>();
  for (const r of ((project.Resources as Node)?.Resource ?? []) as Node[]) resourceName.set(textOf(r.UID), textOf(r.Name));
  const assigned = new Map<string, string[]>();
  for (const a of ((project.Assignments as Node)?.Assignment ?? []) as Node[]) {
    const name = resourceName.get(textOf(a.ResourceUID));
    if (name) assigned.set(textOf(a.TaskUID), [...(assigned.get(textOf(a.TaskUID)) ?? []), name]);
  }

  const level = (x: Node) => Number(textOf(x.OutlineLevel) || 1);
  const isSummary = (x: Node) => textOf(x.Summary) === '1';
  // Some plans wrap everything in one top summary named after the project; phases are then one level down.
  const tops = tasks.filter((x) => level(x) === 1 && isSummary(x));
  const phaseLevel = tops.length === 1 && tasks.some((x) => level(x) === 2 && isSummary(x)) ? 2 : 1;

  const sheet: Sheet = {
    format: 'msproject',
    headers: ['Name', 'Notes', 'Phase', 'Start', 'Finish', '% Complete', 'Milestone', 'Priority', 'Resource Names'],
    rows: [],
    lines: [],
  };
  let phase = '';
  for (const x of tasks) {
    const name = textOf(x.Name).trim();
    if (level(x) === 0 || textOf(x.IsNull) === '1' || !name) continue;
    // Anything at or above the phase level ends the phase before it.
    if (level(x) <= phaseLevel) phase = isSummary(x) && level(x) === phaseLevel ? name : '';
    if (isSummary(x)) continue;
    const priority = Number(textOf(x.Priority) || 500);
    sheet.rows.push([
      name,
      textOf(x.Notes),
      phase,
      textOf(x.Start).slice(0, 10),
      textOf(x.Finish).slice(0, 10),
      textOf(x.PercentComplete),
      textOf(x.Milestone) === '1' ? 'yes' : '',
      priority >= 900 ? 'critical' : priority >= 700 ? 'high' : priority >= 400 ? 'medium' : 'low',
      (assigned.get(textOf(x.UID)) ?? []).join('; '),
    ]);
    sheet.lines.push(Number(textOf(x.ID)) || sheet.rows.length);
  }
  if (sheet.rows.length === 0) throw new PlanFileError('import.fileEmpty');
  return sheet;
}

/** Works out the file type from its content, not its name, and reads it. */
export function readPlanFile(bytes: Uint8Array): Sheet {
  if (bytes.length > MAX_FILE_BYTES) throw new PlanFileError('import.fileTooBig');
  if (bytes.length === 0) throw new PlanFileError('import.fileEmpty');
  // Old binary Office files (.xls, .mpp) start with these bytes.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new PlanFileError('import.fileOldFormat');
  try {
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const table = readXlsx(bytes);
      return fromTable('xlsx', table.rows, table.lines);
    }
    const text = decode(bytes);
    if (text.trimStart().startsWith('<')) {
      if (!/<Project[\s>]/.test(text)) throw new PlanFileError('import.fileUnknown');
      return parseMsProject(text);
    }
    const rows = parseCsv(text);
    return fromTable('csv', rows, rows.map((_, i) => i + 1));
  } catch (err) {
    if (err instanceof PlanFileError) throw err;
    throw new PlanFileError('import.fileUnknown');
  }
}
