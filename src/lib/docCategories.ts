import { parseDocumentPeriod } from './documentPeriod';
/**
 * Document categories, grouped for the pickers. The original seven names are
 * load-bearing (survey-readiness currency checks, verbal-order filing, and
 * oversight-note auto-filing match on them) and must not be renamed; add new
 * ones freely.
 */
export const DOC_CATEGORY_GROUPS = [
  {
    label: 'Care planning & orders',
    // Healthcare Plan: the RN's condition-specific plans (cardiovascular,
    // endocrine, skin integrity...). The progress note reads this category by
    // name to list the plans a nurse must review (healthcarePlanReview.ts).
    categories: ['Plan of Care (485)', 'Service Plan', 'Nursing Care Plan (GAPP)', 'Healthcare Plan', 'Initial Assessment', 'Nursing Assessment / 60-Day Summary', 'Physician Orders', 'Medication List'],
  },
  {
    label: 'Visits & notes',
    categories: ['Supervisory Visit', 'RN Oversight', 'Progress Note (scanned)'],
  },
  {
    label: 'Medical events',
    // Outside Medical Records: a chart copy another provider releases to us
    // (often answering an ROI), which can bundle visit notes, labs and history
    // that would otherwise be split across the categories beside it.
    categories: ['Outside Medical Records', 'Hospital Discharge', 'ER / Urgent Care Visit', 'Specialist / Physician Visit', 'Lab & Diagnostic Results', 'Incident Report'],
  },
  {
    label: 'Program & payer',
    categories: ['Authorization / Letter of Notification', 'ISP / Plan of Treatment', 'Consent / Release (ROI)', 'Eligibility / Medicaid'],
  },
  {
    label: 'Other',
    categories: ['Provider Correspondence', 'Other'],
  },
] as const;

export const DOC_CATEGORIES = DOC_CATEGORY_GROUPS.flatMap((g) => g.categories) as readonly DocCategory[];
export type DocCategory = (typeof DOC_CATEGORY_GROUPS)[number]['categories'][number];

/** True when the value is one of the client document categories. */
export function isDocCategory(v: string): v is DocCategory {
  return (DOC_CATEGORIES as readonly string[]).includes(v);
}

export interface FileFaxToClientInput {
  patientId: string;
  category: string;
  title: string;
  docDate: string; // YYYY-MM-DD
  /** The period the records cover, both ISO dates or both empty. */
  periodStart?: string;
  periodEnd?: string;
}

export type FileFaxToClientField = 'patientId' | 'category' | 'title' | 'docDate' | 'period';

/** Field errors for filing an incoming fax into a client's Documents. */
export function validateFileFaxToClient(input: Partial<FileFaxToClientInput>, todayISO: string): Partial<Record<FileFaxToClientField, string>> {
  const e: Partial<Record<FileFaxToClientField, string>> = {};
  // A referral id from the GAPP site's intake looks like ext_<hash>, so
  // underscores (and hyphens) must pass here as well as plain client ids.
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(input.patientId || ''))) e.patientId = 'Choose the client or referral this fax belongs to.';
  if (!isDocCategory(String(input.category || ''))) e.category = 'Choose a category.';
  const title = String(input.title || '').trim();
  if (!title) e.title = 'Give the document a title.';
  else if (title.length > 200) e.title = 'Keep the title under 200 characters.';
  const d = String(input.docDate || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) e.docDate = 'Enter the document date.';
  else if (d > todayISO) e.docDate = 'The document date cannot be in the future.';
  const period = parseDocumentPeriod(input);
  if (!period.ok) e.period = period.error;
  return e;
}
