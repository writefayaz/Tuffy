import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { parseCsv, parseMsProject, PlanFileError, readPlanFile, type Sheet } from '@/lib/planFile';
import { buildRows, detectDayFirst, guessMapping, parseDate } from '@/lib/planImport';
import { readXlsx, writeXlsx } from '@/lib/xlsx';

const text = (s: string) => new TextEncoder().encode(s);

describe('reading CSV', () => {
  it('handles quotes, commas and line breaks inside a cell', () => {
    expect(parseCsv('Task,Notes\r\n"Fit, gap","Line one\nLine two"\r\n"Say ""go""",\r\n')).toEqual([
      ['Task', 'Notes'],
      ['Fit, gap', 'Line one\nLine two'],
      ['Say "go"', ''],
    ]);
  });

  it('accepts semicolons and tabs as the separator', () => {
    expect(parseCsv('Task;Start\nBuild;01.02.2027')[1]).toEqual(['Build', '01.02.2027']);
    expect(parseCsv('Task\tStart\nBuild\t2027-02-01')[1]).toEqual(['Build', '2027-02-01']);
  });

  it('drops the byte-order mark and blank rows, and keeps the file row numbers', () => {
    const sheet = readPlanFile(text('﻿Task,Start\n\nBuild,2027-02-01\n,\nTest,2027-03-01\n'));
    expect(sheet.format).toBe('csv');
    expect(sheet.headers).toEqual(['Task', 'Start']);
    expect(sheet.rows.map((r) => r[0])).toEqual(['Build', 'Test']);
    expect(sheet.lines).toEqual([3, 5]);
  });
});

describe('reading Excel', () => {
  it('reads back what it wrote, with dates and numbers intact', () => {
    const bytes = writeXlsx('Plan', [
      ['Task', 'Start', 'Progress %', 'Notes'],
      ['Design & <build>', { date: '2027-02-28' }, 40, 'Zoë says "ok"'],
      ['Go-live', { date: '2028-02-29' }, 0, null],
    ]);
    expect(readXlsx(bytes).rows).toEqual([
      ['Task', 'Start', 'Progress %', 'Notes'],
      ['Design & <build>', '2027-02-28', '40', 'Zoë says "ok"'],
      ['Go-live', '2028-02-29', '0', ''],
    ]);
  });

  it('reads a workbook the way Excel saves it: shared strings, styled dates and percentages, gaps', () => {
    const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const files: Record<string, string> = {
      'xl/workbook.xml': `<workbook ${ns} xmlns:r="${rel}"><sheets><sheet name="Plan" sheetId="7" r:id="rId3"/></sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': `<Relationships><Relationship Id="rId3" Target="worksheets/sheet7.xml"/><Relationship Id="rId4" Target="styles.xml"/></Relationships>`,
      'xl/sharedStrings.xml': `<sst ${ns}><si><t>Task</t></si><si><t>Finish</t></si><si><t>% Complete</t></si><si><r><t>Blue</t></r><r><t xml:space="preserve">print</t></r></si></sst>`,
      // Style 1 is a custom date format, style 2 the built-in percentage, style 3 built-in date.
      'xl/styles.xml': `<styleSheet ${ns}><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy;@"/></numFmts><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="9"/><xf numFmtId="14"/></cellXfs></styleSheet>`,
      'xl/worksheets/sheet7.xml': `<worksheet ${ns}><sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row>
        <row r="2"></row>
        <row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3" s="1"><v>46419</v></c><c r="D3" s="2"><v>0.5</v></c></row>
        <row r="4"><c r="A4" t="str"><f>A3</f><v>Copy</v></c><c r="B4" s="3"><v>46419.75</v></c><c r="D4"><v>7</v></c></row>
      </sheetData></worksheet>`,
    };
    const bytes = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
    const sheet = readPlanFile(bytes);
    expect(sheet.format).toBe('xlsx');
    expect(sheet.headers).toEqual(['Task', 'Finish', '', '% Complete']);
    expect(sheet.rows).toEqual([
      ['Blueprint', '2027-02-01', '', '50'],
      // 46419.75 is 1 February at 18:00: a time of day is kept.
      ['Copy', '2027-02-01T18:00', '', '7'],
    ]);
    expect(sheet.lines).toEqual([3, 4]);
  });
});

describe('reading MS Project XML', () => {
  const task = (id: number, name: string, level: number, extra = '') =>
    `<Task><UID>${id}</UID><ID>${id}</ID><Name>${name}</Name><OutlineLevel>${level}</OutlineLevel>${extra}</Task>`;
  const dates = '<Start>2027-01-04T08:00:00</Start><Finish>2027-01-15T17:00:00</Finish>';
  const wrap = (tasks: string) => `<?xml version="1.0"?><Project xmlns="http://schemas.microsoft.com/project"><Tasks>${tasks}</Tasks>
    <Resources><Resource><UID>1</UID><Name>Anna Lee</Name></Resource></Resources>
    <Assignments><Assignment><TaskUID>2</TaskUID><ResourceUID>1</ResourceUID></Assignment><Assignment><TaskUID>3</TaskUID><ResourceUID>-65535</ResourceUID></Assignment></Assignments></Project>`;

  it('uses the top summary as the phase and leaves summaries out', () => {
    const sheet = parseMsProject(
      wrap(
        task(0, 'My project', 0, '<Summary>1</Summary>') +
          task(1, 'Prepare', 1, '<Summary>1</Summary>') +
          task(2, 'Kick-off &amp; plan', 2, `${dates}<PercentComplete>50</PercentComplete><Priority>800</Priority><Notes>Bring cake</Notes>`) +
          task(3, 'Charter signed', 2, `${dates}<Milestone>1</Milestone>`) +
          task(4, 'Loose task', 1, dates) +
          task(5, '', 1, '<IsNull>1</IsNull>'),
      ),
    );
    expect(sheet.rows).toEqual([
      ['Kick-off & plan', 'Bring cake', 'Prepare', '2027-01-04', '2027-01-15', '50', '', 'high', 'Anna Lee'],
      ['Charter signed', '', 'Prepare', '2027-01-04', '2027-01-15', '', 'yes', 'medium', ''],
      ['Loose task', '', '', '2027-01-04', '2027-01-15', '', '', 'medium', ''],
    ]);
    expect(sheet.lines).toEqual([2, 3, 4]);
    expect(guessMapping(sheet.headers)).toMatchObject({ name: 0, description: 1, phase: 2, start_date: 3, end_date: 4, progress: 5, is_milestone: 6, priority: 7, assignee: 8 });
  });

  it('looks one level down when a single summary wraps the whole plan', () => {
    const sheet = parseMsProject(
      wrap(task(1, 'Programme', 1, '<Summary>1</Summary>') + task(2, 'Explore', 2, '<Summary>1</Summary>') + task(3, 'Workshops', 3, dates)),
    );
    expect(sheet.rows[0][2]).toBe('Explore');
  });

  it('is recognised by its content', () => {
    expect(readPlanFile(text(wrap(task(1, 'Only task', 1, dates)))).format).toBe('msproject');
  });
});

describe('files we cannot read', () => {
  const key = (bytes: Uint8Array) => {
    try {
      readPlanFile(bytes);
    } catch (err) {
      return (err as PlanFileError).key;
    }
    return null;
  };

  it('names the problem', () => {
    expect(key(new Uint8Array())).toBe('import.fileEmpty');
    expect(key(text('Task,Start\n'))).toBe('import.fileEmpty');
    expect(key(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toBe('import.fileOldFormat');
    expect(key(text('<html><body>Not a plan</body></html>'))).toBe('import.fileUnknown');
    expect(key(new Uint8Array([0x50, 0x4b, 3, 4, 9, 9, 9]))).toBe('import.fileUnknown');
  });
});

describe('dates', () => {
  it('reads the common ways of writing a date', () => {
    for (const s of ['2027-03-04', '2027/3/4', '04/03/2027', '4.3.27', '04-Mar-27', '4 March 2027', 'Mar 4, 2027', 'Thu 04/03/27', '2027-03-04T08:00:00', '04/03/2027 17:00']) {
      expect(parseDate(s), s).toBe('2027-03-04');
    }
    expect(parseDate('03/04/2027', false)).toBe('2027-03-04');
    expect(parseDate('46419')).toBe('2027-02-01');
  });

  it('refuses dates that do not exist', () => {
    for (const s of ['31/02/2027', '2027-13-01', 'soon', '', '12/2027']) expect(parseDate(s), s).toBeNull();
  });

  it('works out whether a file writes the day or the month first', () => {
    expect(detectDayFirst(['01/02/2027', '25/02/2027'])).toBe(true);
    expect(detectDayFirst(['01/02/2027', '02/25/2027'])).toBe(false);
    expect(detectDayFirst(['01/02/2027', '2027-02-25'])).toBe(true);
  });
});

describe('turning rows into tasks', () => {
  const lookups = {
    phase: [{ id: 'ph-1', name: 'Prepare' }, { id: 'ph-2', name: 'Explore' }],
    workstream: [{ id: 'ws-1', name: 'Finance (FI/CO)' }],
    user: [{ id: 'u-1', name: 'Anna Lee' }, { id: 'u-2', name: 'Bob Roy' }],
  };
  const sheet = (headers: string[], ...rows: string[][]): Sheet => ({ format: 'csv', headers, rows, lines: rows.map((_, i) => i + 2) });
  const build = (s: Sheet) => buildRows(s, guessMapping(s.headers), lookups);
  const keys = (notes: { key: string }[]) => notes.map((n) => n.key);

  it('matches the headings of our own export and of MS Project', () => {
    expect(guessMapping(['Task', 'Description', 'Phase', 'Workstream', 'Status', 'Priority', 'Start', 'End', 'Progress %', 'Assigned to', 'Milestone', 'Milestone type']))
      .toEqual({ name: 0, description: 1, phase: 2, workstream: 3, status: 4, priority: 5, start_date: 6, end_date: 7, progress: 8, assignee: 9, is_milestone: 10, milestone_type: 11 });
    expect(guessMapping(['ID', 'Task Name', 'Duration', 'Start', 'Finish', '% Complete', 'Resource Names']))
      .toMatchObject({ name: 1, start_date: 3, end_date: 4, progress: 5, assignee: 6, phase: null });
  });

  it('fills a complete task', () => {
    const [row] = build(sheet(
      ['Task', 'Phase', 'Workstream', 'Status', 'Priority', 'Start', 'End', 'Progress %', 'Assigned to'],
      ['Fit-to-standard workshops', 'explore', 'finance (fi/co)', 'In progress', 'Urgent', '01/03/2027', '26/03/2027', '35%', 'Anna Lee[50%]; Carl'],
    ));
    expect(row.errors).toEqual([]);
    expect(row.warnings).toEqual([]);
    expect(row.line).toBe(2);
    expect(row.values).toEqual({
      name: 'Fit-to-standard workshops', description: '', phase_id: 'ph-2', workstream_id: 'ws-1', status: 'in_progress', priority: 'critical',
      start_date: '2027-03-01', end_date: '2027-03-26', progress: 35, assignee_user_id: 'u-1', is_milestone: false, milestone_type: null,
    });
  });

  it('works the status out from the progress when the file has none', () => {
    const rows = build(sheet(['Task', 'Start', '% Complete'], ['A', '2027-01-04', '100'], ['B', '2027-01-04', '20'], ['C', '2027-01-04', '']));
    expect(rows.map((r) => [r.values.status, r.values.progress, r.values.end_date])).toEqual([
      ['completed', 100, '2027-01-04'],
      ['in_progress', 20, '2027-01-04'],
      ['not_started', 0, '2027-01-04'],
    ]);
  });

  it('puts a milestone on its end date', () => {
    const [row] = build(sheet(['Task', 'Start', 'Finish', 'Milestone', 'Milestone type'], ['Go-live', '2027-09-01', '2027-09-06', 'Yes', 'Go live']));
    expect(row.values).toMatchObject({ is_milestone: true, milestone_type: 'go_live', start_date: '2027-09-06', end_date: '2027-09-06' });
  });

  it('leaves out rows that cannot become a task, and says why', () => {
    const rows = build(sheet(
      ['Task', 'Start', 'End'],
      ['', '2027-01-04', '2027-01-08'],
      ['No dates', '', ''],
      ['Bad date', 'next week', '2027-01-08'],
      ['Backwards', '2027-02-01', '2027-01-08'],
    ));
    expect(rows.map((r) => keys(r.errors))).toEqual([['import.nameMissing'], ['import.dateMissing'], ['import.dateInvalid'], ['import.endBeforeStart']]);
  });

  it('imports a row with unknown names, and notes what it dropped', () => {
    const [row] = build(sheet(
      ['Task', 'Start', 'Phase', 'Workstream', 'Status', 'Priority', 'Progress', 'Owner'],
      ['Odd one', '2027-01-04', 'Blueprint', 'Robots', 'Sideways', 'Whenever', '140', 'Zed'],
    ));
    expect(row.errors).toEqual([]);
    expect(keys(row.warnings).sort()).toEqual([
      'import.assigneeUnknown', 'import.phaseUnknown', 'import.priorityUnknown', 'import.progressIgnored', 'import.statusUnknown', 'import.workstreamUnknown',
    ]);
    expect(row.values).toMatchObject({ phase_id: null, workstream_id: null, status: 'not_started', priority: 'medium', progress: 0, assignee_user_id: null });
  });
});
