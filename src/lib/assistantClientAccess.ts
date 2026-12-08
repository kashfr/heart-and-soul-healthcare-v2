import { isAssistantRole } from '@/lib/roles';
import { PROGRAMS } from './programs';
import type { Role } from './auth';

/**
 * One assistant's client access. `scope: 'all'` is every client, including
 * ones with no program set and programs added later. `scope: 'programs'` is
 * only the client groups listed in `programs` (program ids from programs.ts:
 * 'now-comp', 'gapp', 'edwp', 'icwp'), any number of them.
 *
 * Before December 2026 the scope was 'gapp' | 'all' with no list; a stored
 * `scope: 'gapp'` is read as the GAPP group alone.
 */
export interface AssistantClientGrant {
  uid: string;
  scope: 'all' | 'programs';
  programs: string[];
  editInfo: boolean;
  uploadDocuments: boolean;
}

export interface AssistantClientsSettings {
  grants: AssistantClientGrant[];
}

const PROGRAM_IDS = PROGRAMS.map((p) => p.id);

/** The grant's program list as stored, or null when it is not a valid one. */
function readPrograms(v: Record<string, unknown>): string[] | null {
  if (v.scope === 'all') return [];
  if (v.scope === 'gapp' && v.programs === undefined) return ['gapp'];
  if (v.scope !== 'programs' || !Array.isArray(v.programs) || v.programs.length === 0) return null;
  const list = v.programs as unknown[];
  if (!list.every((p) => typeof p === 'string' && PROGRAM_IDS.includes(p))) return null;
  if (new Set(list).size !== list.length) return null;
  // Stored in programs.ts order so equal grants compare equal.
  return PROGRAM_IDS.filter((id) => list.includes(id));
}

/** Accepts the current shape and the legacy `scope: 'gapp'` one. */
export function isAssistantClientGrant(value: unknown): value is AssistantClientGrant {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return typeof v.uid === 'string' && v.uid.trim().length > 0 && v.uid.length <= 128
    && !v.uid.includes('/') && readPrograms(v) !== null
    && typeof v.editInfo === 'boolean' && typeof v.uploadDocuments === 'boolean';
}

/** Invalid/duplicate grants are denied, never broadened by a default scope. */
export function mergeAssistantClients(value: unknown): AssistantClientsSettings {
  const raw = (value as Partial<AssistantClientsSettings> | null)?.grants;
  if (!Array.isArray(raw)) return { grants: [] };
  const grants = raw.filter(isAssistantClientGrant).map((g): AssistantClientGrant => {
    const programs = readPrograms(g as unknown as Record<string, unknown>) ?? [];
    return {
      uid: g.uid.trim(), scope: (g.scope as string) === 'all' ? 'all' : 'programs', programs,
      editInfo: g.editInfo, uploadDocuments: g.uploadDocuments,
    };
  });
  return { grants: grants.filter((g) => grants.filter((other) => other.uid === g.uid).length === 1) };
}

export function getAssistantClientGrant(
  settings: AssistantClientsSettings | undefined,
  uid: string | null | undefined,
  role: Role | null | undefined,
): AssistantClientGrant | null {
  if (!uid || !isAssistantRole(role)) return null;
  return mergeAssistantClients(settings).grants.find((g) => g.uid === uid) ?? null;
}

export function canAccessAssistantClient(grant: AssistantClientGrant | null, program: unknown): boolean {
  if (!grant) return false;
  return grant.scope === 'all' || (typeof program === 'string' && grant.programs.includes(program));
}

/** "All Clients" or the group labels, for notices and summaries. */
export function describeAssistantClientScope(grant: AssistantClientGrant): string {
  if (grant.scope === 'all') return 'All Clients';
  return PROGRAMS.filter((p) => grant.programs.includes(p.id)).map((p) => p.label).join(', ');
}
