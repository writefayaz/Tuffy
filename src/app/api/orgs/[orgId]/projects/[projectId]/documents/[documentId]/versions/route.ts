import { NextResponse } from 'next/server';
import { t } from '@/i18n';
import { api } from '@/server/api';
import { addVersion, MAX_DOCUMENT_BYTES } from '@/server/documents';

type Params = { params: Promise<{ orgId: string; projectId: string; documentId: string }> };

/** Adds a file to a document. Send it as form data: "file", and optionally "note". */
export async function POST(request: Request, { params }: Params) {
  const { orgId, projectId, documentId } = await params;
  // Refuse an oversized upload before reading it into memory.
  if (Number(request.headers.get('content-length') ?? 0) > MAX_DOCUMENT_BYTES + 1_000_000) {
    return NextResponse.json({ error: t('error.fileTooBig') }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: t('error.fileEmpty') }, { status: 422 });
  const note = form?.get('note');
  return api(
    async (actor) => ({
      version: await addVersion(actor, { orgId, projectId }, documentId, {
        fileName: file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
        note: typeof note === 'string' ? note : undefined,
      }),
    }),
    201,
  );
}
