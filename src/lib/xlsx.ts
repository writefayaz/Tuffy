// A small reader and writer for Excel workbooks (.xlsx). A workbook is a zip of XML
// files; we read the first sheet as a table of text, and write one sheet with a bold
// header row. Runs in the browser and in Node.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import { fromDayNumber, isIsoDate, toDayNumber } from './dates';

/** Excel counts days from 30 December 1899; our day numbers count from 1 January 1970. */
const EXCEL_EPOCH = 25569;
const MAX_PART_BYTES = 50_000_000;

type Node = Record<string, unknown>;

export function xmlParser(arrays: string[]): XMLParser {
  return new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseTagValue: false,
    isArray: (name) => arrays.includes(name),
  });
}

/** The text of an element, whether or not it carries attributes. */
export function textOf(node: unknown): string {
  if (node === undefined || node === null) return '';
  if (typeof node === 'object') return String((node as Node)['#text'] ?? '');
  return String(node);
}

function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const code = ch.charCodeAt(0);
    if (code < 65 || code > 90) break;
    n = n * 26 + (code - 64);
  }
  return n - 1;
}

/** Which cell styles show a number as a date, and which as a percentage. */
function numberStyles(stylesXml: string | undefined): ('date' | 'percent' | null)[] {
  if (!stylesXml) return [];
  const sheet = (xmlParser(['numFmt', 'xf']).parse(stylesXml).styleSheet ?? {}) as Node;
  const custom = new Map<string, string>();
  for (const f of ((sheet.numFmts as Node)?.numFmt ?? []) as Node[]) custom.set(String(f['@_numFmtId']), String(f['@_formatCode'] ?? ''));
  return (((sheet.cellXfs as Node)?.xf ?? []) as Node[]).map((xf) => {
    const id = Number(xf['@_numFmtId'] ?? 0);
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) return 'date';
    if (id === 9 || id === 10) return 'percent';
    // Custom formats: drop quoted text and [colour] parts, then look at what is left.
    const code = (custom.get(String(id)) ?? '').replace(/"[^"]*"|\[[^\]]*\]/g, '');
    if (code.includes('%')) return 'percent';
    return /[dmyhs]/i.test(code) && !/general/i.test(code) ? 'date' : null;
  });
}

export interface SheetTable {
  rows: string[][];
  /** The spreadsheet row number of each entry in `rows`. */
  lines: number[];
}

/** Reads the first sheet. Dates come back as YYYY-MM-DD and percentages as 0 to 100. */
export function readXlsx(bytes: Uint8Array): SheetTable {
  const wanted = /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/;
  const files = unzipSync(bytes, { filter: (f) => wanted.test(f.name) && f.originalSize < MAX_PART_BYTES });
  const read = (name: string) => (files[name] ? strFromU8(files[name]) : undefined);

  const workbook = (xmlParser(['sheet']).parse(read('xl/workbook.xml') ?? '').workbook ?? {}) as Node;
  const first = (((workbook.sheets as Node)?.sheet ?? []) as Node[])[0];
  if (!first) throw new Error('no sheet');
  const rels = ((xmlParser(['Relationship']).parse(read('xl/_rels/workbook.xml.rels') ?? '').Relationships as Node)?.Relationship ?? []) as Node[];
  const target = String(rels.find((r) => r['@_Id'] === first['@_r:id'])?.['@_Target'] ?? 'worksheets/sheet1.xml');
  const sheetXml = read(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  if (!sheetXml) throw new Error('no sheet');
  const date1904 = ['1', 'true'].includes(String((workbook.workbookPr as Node)?.['@_date1904'] ?? ''));

  const sst = (xmlParser(['si', 'r']).parse(read('xl/sharedStrings.xml') ?? '<sst/>').sst ?? {}) as Node;
  const richText = (si: Node | undefined) =>
    si ? (si.r ? (si.r as Node[]).map((r) => textOf(r.t)).join('') : textOf(si.t)) : '';
  const shared = ((sst.si ?? []) as Node[]).map(richText);
  const styles = numberStyles(read('xl/styles.xml'));

  const data = (xmlParser(['row', 'c', 'r']).parse(sheetXml).worksheet as Node)?.sheetData as Node | undefined;
  const table: SheetTable = { rows: [], lines: [] };
  let width = 0;
  ((data?.row ?? []) as Node[]).forEach((row, at) => {
    const cells: string[] = [];
    ((row.c ?? []) as Node[]).forEach((c, i) => {
      const col = c['@_r'] ? columnIndex(String(c['@_r'])) : i;
      const raw = textOf(c.v);
      const type = c['@_t'];
      let value = raw;
      if (type === 's') value = shared[Number(raw)] ?? '';
      else if (type === 'inlineStr') value = richText(c.is as Node);
      else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
      else if (type === 'e') value = '';
      else if (type === 'd') value = raw.slice(0, 10);
      else if (type !== 'str' && raw !== '' && Number.isFinite(Number(raw))) {
        const style = styles[Number(c['@_s'] ?? 0)];
        if (style === 'date') {
          const serial = Number(raw);
          value = fromDayNumber(Math.floor(serial) - EXCEL_EPOCH + (date1904 ? 1462 : 0));
          // A date with a time of day keeps it, as YYYY-MM-DDTHH:MM.
          const minutes = Math.round((serial - Math.floor(serial)) * 1440);
          if (minutes > 0 && minutes < 1440) value += `T${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
        }
        else if (style === 'percent') value = String(Math.round(Number(raw) * 1_000_000) / 10_000);
      }
      cells[col] = value.trim();
    });
    for (let i = 0; i < cells.length; i++) cells[i] ??= '';
    if (cells.every((v) => v === '')) return;
    width = Math.max(width, cells.length);
    table.rows.push(cells);
    table.lines.push(Number(row['@_r'] ?? at + 1));
  });
  for (const r of table.rows) while (r.length < width) r.push('');
  return table;
}

export type Cell = string | number | boolean | null | undefined | { date: string } | { datetime: string };

function esc(text: string): string {
  return text
    // Control characters are not allowed in XML.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** Writes one sheet. The first row is the header: bold, and frozen while scrolling. */
export function writeXlsx(sheetName: string, rows: Cell[][]): Uint8Array {
  const widths: number[] = [];
  const body = rows
    .map((row, r) => {
      const cells = row.map((cell, c) => {
        const ref = `${columnName(c)}${r + 1}`;
        const shown = cell && typeof cell === 'object' ? ('date' in cell ? cell.date : cell.datetime) : String(cell ?? '');
        widths[c] = Math.min(60, Math.max(widths[c] ?? 8, shown.split('\n')[0].length + 2));
        if (cell === null || cell === undefined || cell === '') return '';
        if (typeof cell === 'object' && 'datetime' in cell) {
          // A date with a time is the day count plus the fraction of the day that has passed.
          const [day, time = '00:00'] = cell.datetime.split('T');
          const [h, m] = time.split(':').map(Number);
          return isIsoDate(day) ? `<c r="${ref}" s="3"><v>${toDayNumber(day) + EXCEL_EPOCH + (h * 60 + m) / 1440}</v></c>` : '';
        }
        if (typeof cell === 'object') {
          return isIsoDate(cell.date) ? `<c r="${ref}" s="1"><v>${toDayNumber(cell.date) + EXCEL_EPOCH}</v></c>` : '';
        }
        if (typeof cell === 'number' && Number.isFinite(cell)) return `<c r="${ref}"><v>${cell}</v></c>`;
        if (typeof cell === 'boolean') return `<c r="${ref}" t="b"><v>${cell ? 1 : 0}</v></c>`;
        return `<c r="${ref}" t="inlineStr"${r === 0 ? ' s="2"' : ''}><is><t xml:space="preserve">${esc(String(cell))}</t></is></c>`;
      });
      return `<row r="${r + 1}">${cells.join('')}</row>`;
    })
    .join('');
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  const name = esc(sheetName.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet1');

  const parts: Record<string, string> = {
    '[Content_Types].xml': `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `${HEAD}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${HEAD}<workbook xmlns="${NS}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${HEAD}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    // Cell styles: 0 plain, 1 date, 2 bold.
    'xl/styles.xml': `${HEAD}<styleSheet xmlns="${NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="22" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    'xl/worksheets/sheet1.xml': `${HEAD}<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${body}</sheetData></worksheet>`,
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([path, xml]) => [path, strToU8(xml)])));
}
