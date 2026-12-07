import { expect, it } from 'vitest';
import { ALL_ROLES, ROLE_LABELS, isAssistantRole, roleLabel } from './roles';

it('lists every labelled role exactly once, including both assistant roles', () => {
  expect([...ALL_ROLES].sort()).toEqual(Object.keys(ROLE_LABELS).sort());
  expect(ALL_ROLES).toContain('va');
  expect(ALL_ROLES).toContain('assistant');
});

it('treats only the two office roles as assistants', () => {
  expect(ALL_ROLES.filter(isAssistantRole)).toEqual(['va', 'assistant']);
  expect(isAssistantRole(undefined)).toBe(false);
});

it('labels roles and returns an empty label for anything unknown', () => {
  expect(roleLabel('assistant')).toBe('Assistant');
  expect(roleLabel('va')).toBe('Virtual Assistant');
  expect(roleLabel('owner')).toBe('');
});
