import { NextResponse } from 'next/server';
import { AdminAuthError } from '@/lib/adminAuthGuard';
import { requireFaxAccess } from '@/lib/faxCenterServer';
import { readFaxDraftAttachment } from '@/lib/faxDraftServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/fax/drafts/[draftId]/file/[attId]  one PDF saved on a draft. */
export async function GET(request: Request, { params }: { params: Promise<{ draftId: string; attId: string }> }) {
  try {
    await requireFaxAccess(request);
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  const { draftId, attId } = await params;
  const file = await readFaxDraftAttachment(draftId, attId);
  if (!file) return NextResponse.json({ error: 'File not found.' }, { status: 404 });
  return new NextResponse(new Uint8Array(file.bytes), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${file.fileName.replace(/"/g, '')}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
