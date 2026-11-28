import { notFound } from 'next/navigation';
import { AppError } from './errors';

/** For pages: a record the person cannot see becomes a 404, never a hint that it exists. */
export async function orNotFound<T>(load: Promise<T>): Promise<T> {
  try {
    return await load;
  } catch (err) {
    if (err instanceof AppError && (err.status === 404 || err.status === 403)) notFound();
    // A malformed id in the URL is also "not found".
    if ((err as { code?: string }).code === '22P02') notFound();
    throw err;
  }
}

/** A module that is switched off has no page. */
export function requireModule(modules: { key: string; enabled: boolean }[], key: string) {
  if (!modules.some((m) => m.key === key && m.enabled)) notFound();
}
