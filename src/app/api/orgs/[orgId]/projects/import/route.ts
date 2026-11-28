import { NextResponse } from 'next/server';
import { t } from '@/i18n';
import { api } from '@/server/api';
import { ValidationError } from '@/server/errors';
import { importProject, MAX_IMPORT_BYTES } from '@/server/transfer';

type Params = { params: Promise<{ orgId: string }> };

/** Creates a project from an export file. Send it as form data: "file". */
export async function POST(request: Request, { params }: Params) {
  const { orgId } = await params;
  if (Number(request.headers.get('content-length') ?? 0) > MAX_IMPORT_BYTES + 100_000) {
    return NextResponse.json({ error: t('error.transferTooBig') }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  return api(async (actor) => {
    if (!(file instanceof File) || file.size === 0) throw new ValidationError('error.transferNotAFile');
    if (file.size > MAX_IMPORT_BYTES) throw new ValidationError('error.transferTooBig');
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      throw new ValidationError('error.transferNotAFile');
    }
    return importProject(actor, orgId, parsed);
  }, 201);
}
