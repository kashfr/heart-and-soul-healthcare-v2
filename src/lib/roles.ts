/**
 * Role helpers with no Firebase imports, so client pages, server routes and
 * tests can all share them.
 *
 * Two office roles sit beside the clinical ones: the Virtual Assistant
 * (`va`, works remotely from outside the US) and the Assistant
 * (`assistant`, works in the US). They share one permission model: nothing
 * clinical, and every office area (clients, referrals, fax, EDWP consents)
 * is opened person by person in Settings. The only difference is the
 * "not set yet" default of the older EDWP Consents picker, which was written
 * for the virtual assistant and stays hers alone.
 */
import type { Role } from './auth';

export type AssistantRole = 'va' | 'assistant';

export const ASSISTANT_ROLES: readonly AssistantRole[] = ['va', 'assistant'];

/** True for either office assistant role. */
export function isAssistantRole(role: unknown): role is AssistantRole {
  return role === 'va' || role === 'assistant';
}

/** Every role an account can hold. The invite and edit routes both validate
 *  against this one list, so a new role cannot be creatable but not
 *  assignable (the edit route once kept its own shorter copy). */
export const ALL_ROLES: readonly Role[] = ['admin', 'supervisor', 'nurse', 'va', 'assistant'];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Admin',
  supervisor: 'Supervisor',
  nurse: 'Nurse',
  va: 'Virtual Assistant',
  assistant: 'Assistant',
};

export function roleLabel(role: unknown): string {
  return typeof role === 'string' && role in ROLE_LABELS ? ROLE_LABELS[role as Role] : '';
}
