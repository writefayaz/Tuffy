import { NextResponse } from 'next/server';
import { t } from '@/i18n';
import { getVersionFile } from '@/server/documents';
import { AppError } from '@/server/errors';
import { currentActor } from '@/server/session';

type Params = { params: Promise<{ orgId: string; projectId: string; documentId: string; versionId: string }> };

/** Downloads one stored file. Only people who can open the project get it. */
export async function GET(_request: Request, { params }: Params) {
  const { orgId, projectId, versionId } = await params;
  try {
    const actor = await currentActor();
    if (!actor) return NextResponse.json({ error: t('error.forbidden') }, { status: 401 });
    const { fileName, bytes } = await getVersionFile(actor, { orgId, projectId }, versionId);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        // Always a download, never shown in the page: an uploaded HTML file must not run here.
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({ error: t(err.key, err.vars) }, { status: err.status });
    console.error(err);
    return NextResponse.json({ error: t('error.unexpected') }, { status: 500 });
  }
}
