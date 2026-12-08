import { describe, expect, it } from 'vitest';
import { canAccessAssistantClient, describeAssistantClientScope, getAssistantClientGrant, mergeAssistantClients } from './assistantClientAccess';
import { mergeWithDefaults, validateSettings, SettingsValidationError } from './settings';

const grant = { uid: 'va1', scope: 'programs' as const, programs: ['gapp'], editInfo: true, uploadDocuments: true };
const all = { ...grant, scope: 'all' as const, programs: [] };
describe('assistant client grants', () => {
  it('defaults to no access and only applies to the named VA', () => {
    expect(mergeWithDefaults(null).assistantClients.grants).toEqual([]);
    expect(getAssistantClientGrant(undefined, 'va1', 'va')).toBeNull();
    expect(getAssistantClientGrant({ grants: [grant] }, 'other', 'va')).toBeNull();
    expect(getAssistantClientGrant({ grants: [grant] }, 'va1', 'nurse')).toBeNull();
    expect(getAssistantClientGrant({ grants: [grant] }, 'va1', 'va')).toEqual(grant);
  });
  it('limits a grant to its client groups and supports explicit all-client access', () => {
    expect(canAccessAssistantClient(grant, 'gapp')).toBe(true);
    expect(canAccessAssistantClient(grant, 'now-comp')).toBe(false);
    expect(canAccessAssistantClient(grant, undefined)).toBe(false);
    expect(canAccessAssistantClient(all, 'now-comp')).toBe(true);
    expect(canAccessAssistantClient(all, undefined)).toBe(true);
    expect(canAccessAssistantClient(null, 'gapp')).toBe(false);
  });
  it('lets one assistant hold several client groups', () => {
    const multi = { ...grant, programs: ['now-comp', 'icwp'] };
    expect(canAccessAssistantClient(multi, 'now-comp')).toBe(true);
    expect(canAccessAssistantClient(multi, 'icwp')).toBe(true);
    expect(canAccessAssistantClient(multi, 'gapp')).toBe(false);
    expect(canAccessAssistantClient(multi, 'edwp')).toBe(false);
    expect(describeAssistantClientScope(multi)).toBe('NOW/COMP, ICWP');
    expect(describeAssistantClientScope(all)).toBe('All Clients');
    // Saved in programs.ts order whatever order they were checked in.
    expect(mergeAssistantClients({ grants: [{ ...grant, programs: ['icwp', 'gapp', 'now-comp'] }] }).grants[0].programs)
      .toEqual(['now-comp', 'gapp', 'icwp']);
  });
  it('reads a grant saved before client groups as GAPP alone', () => {
    const legacy = { uid: 'va1', scope: 'gapp', editInfo: true, uploadDocuments: false };
    expect(mergeAssistantClients({ grants: [legacy] }).grants).toEqual([{ ...grant, uploadDocuments: false }]);
    expect(mergeAssistantClients({ grants: [{ uid: 'va1', scope: 'all', editInfo: true, uploadDocuments: true }] }).grants).toEqual([all]);
  });
  it('does not turn malformed or duplicate grants into permissions', () => {
    expect(mergeAssistantClients({ grants: [{ ...grant, scope: 'bogus' }] }).grants).toEqual([]);
    expect(mergeAssistantClients({ grants: [{ ...grant, editInfo: 'true' }] }).grants).toEqual([]);
    expect(mergeAssistantClients({ grants: [grant, grant] }).grants).toEqual([]);
    expect(mergeAssistantClients({ grants: [{ ...grant, programs: [] }] }).grants).toEqual([]);
    expect(mergeAssistantClients({ grants: [{ ...grant, programs: ['gapp', 'made-up'] }] }).grants).toEqual([]);
    expect(mergeAssistantClients({ grants: [{ ...grant, programs: ['gapp', 'gapp'] }] }).grants).toEqual([]);
    expect(mergeAssistantClients({ grants: [{ ...grant, programs: 'gapp' }] }).grants).toEqual([]);
    expect(() => validateSettings({ assistantClients: { grants: [grant, grant] } })).toThrow(SettingsValidationError);
    expect(() => validateSettings({ assistantClients: { grants: [{ ...grant, scope: 'bogus' }] } })).toThrow(SettingsValidationError);
    expect(() => validateSettings({ assistantClients: { grants: [{ ...grant, programs: [] }] } })).toThrow(SettingsValidationError);
  });
  it('preserves separate read, edit, and upload permissions through settings validation', () => {
    const readOnly = { ...grant, programs: ['now-comp', 'gapp'], editInfo: false, uploadDocuments: false };
    expect(validateSettings({ assistantClients: { grants: [readOnly] } }).assistantClients.grants).toEqual([readOnly]);
  });
});
