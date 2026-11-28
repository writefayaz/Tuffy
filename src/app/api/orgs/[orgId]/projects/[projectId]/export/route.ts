import { NextResponse } from 'next/server';
import { t } from '@/i18n';
import { AppError } from '@/server/errors';
import { currentActor } from '@/server/session';
import { exportProject } from '@/server/transfer';

type Params = { params: Promise<{ orgId: string; projectId: string }> };

/** Downloads a project as one file, for moving it to another installation. */
export async function GET(_request: Request, { params }: Params) {
  const scope = await params;
  try {
    const actor = await currentActor();
    if (!actor) return NextResponse.json({ error: t('error.forbidden') }, { status: 401 });
    const file = await exportProject(actor, scope);
    const name = String(file.project.code ?? 'project').replace(/[^A-Za-z0-9-]/g, '') || 'project';
    return new NextResponse(JSON.stringify(file), {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="tuffy-${name}.json"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({ error: t(err.key, err.vars) }, { status: err.status });
    if ((err as { code?: string }).code === '22P02') return NextResponse.json({ error: t('error.notFound') }, { status: 404 });
    console.error(err);
    return NextResponse.json({ error: t('error.unexpected') }, { status: 500 });
  }
}
