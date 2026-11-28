import en from './en.json';

// Every text the app shows lives in a translation file. To add a language, copy en.json,
// translate the values and register the file here.
const messages: Record<string, unknown> = { en };

export type Vars = Record<string, string | number>;

function lookup(tree: unknown, key: string): string | undefined {
  // Keys are "section.name". The name itself may contain dots (for example permission keys).
  const dot = key.indexOf('.');
  if (dot < 0) return undefined;
  const section = (tree as Record<string, unknown>)[key.slice(0, dot)];
  const value = section && (section as Record<string, unknown>)[key.slice(dot + 1)];
  return typeof value === 'string' ? value : undefined;
}

/** Translates a key such as "error.nameRequired". Unknown keys come back unchanged. */
export function t(key: string, vars: Vars = {}, locale = 'en'): string {
  const text = lookup(messages[locale], key) ?? lookup(messages.en, key) ?? key;
  return text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
}

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function formatDate(iso: string | null | undefined): string {
  return iso ? dateFormat.format(new Date(`${iso}T00:00:00Z`)) : '';
}

export function formatMoney(amount: string | number | null | undefined, currency: string): string {
  if (amount === null || amount === undefined || amount === '') return '';
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(amount));
}

/** A wall-clock time such as '2027-09-04T08:00', shown as "4 Sep 2027, 08:00". */
export function formatDateTime(value: string | null | undefined): string {
  return value ? `${formatDate(value.slice(0, 10))}, ${value.slice(11, 16)}` : '';
}
