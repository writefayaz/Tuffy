import { NextResponse } from 'next/server';
import { t } from '@/i18n';
import type { Actor } from './actor';
import { AppError } from './errors';
import { currentActor } from './session';

/**
 * Wraps a JSON endpoint: requires a signed-in person and turns data-layer errors into
 * status codes (401 not signed in, 403 not allowed, 404 not found, 422 invalid input).
 * The permission check itself lives in the data layer, the same one the screens use.
 */
export async function api<T>(fn: (actor: Actor) => Promise<T>, okStatus = 200) {
  try {
    const actor = await currentActor();
    if (!actor) return NextResponse.json({ error: t('error.forbidden') }, { status: 401 });
    return NextResponse.json(await fn(actor), { status: okStatus });
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({ error: t(err.key, err.vars) }, { status: err.status });
    if ((err as { code?: string }).code === '22P02') return NextResponse.json({ error: t('error.notFound') }, { status: 404 });
    console.error(err);
    return NextResponse.json({ error: t('error.unexpected') }, { status: 500 });
  }
}
