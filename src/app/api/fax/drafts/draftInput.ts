import type { FaxDraftInput } from '@/lib/faxShared';

/** The draft fields from a request body, as strings (never the confirm number). */
export function draftInputFromBody(body: Record<string, unknown>): FaxDraftInput {
  return {
    recipientName: String(body.recipientName || ''),
    recipientOrg: String(body.recipientOrg || ''),
    toNumber: String(body.toNumber || ''),
    regarding: String(body.regarding || ''),
    note: String(body.note || ''),
    includeCover: body.includeCover !== false,
  };
}
