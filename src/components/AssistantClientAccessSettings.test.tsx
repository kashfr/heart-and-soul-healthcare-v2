import { useState } from 'react';
import { expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { AssistantClientAccessSettings } from './AssistantClientAccessSettings';
import type { AssistantClientsSettings } from '@/lib/assistantClientAccess';

const staff = [
  { uid: 'kate', displayName: 'Kate Example', role: 'assistant' },
  { uid: 'sam', displayName: 'Sam Supervisor', role: 'supervisor' },
];
let latest: AssistantClientsSettings = { grants: [] };
function Harness({ error }: { error?: string }) {
  const [value, setValue] = useState<AssistantClientsSettings>({ grants: [] });
  latest = value;
  return <AssistantClientAccessSettings value={value} staff={staff} onChange={setValue} error={error} />;
}
const groups = () => within(screen.getByRole('group', { name: 'Client groups for Kate Example' }));

it('starts a grant with no group, then lets several be picked', () => {
  render(<Harness />);
  expect(screen.queryByText('Sam Supervisor')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: /Kate Example/ }));
  expect(latest.grants).toEqual([{ uid: 'kate', scope: 'programs', programs: [], editInfo: false, uploadDocuments: false }]);
  expect(screen.getByText('Choose All Clients or at least one client group.')).toBeInTheDocument();
  for (const label of ['NOW/COMP', 'GAPP', 'EDWP', 'ICWP']) expect(groups().getByRole('checkbox', { name: label })).not.toBeChecked();
  fireEvent.click(groups().getByRole('checkbox', { name: 'ICWP' }));
  fireEvent.click(groups().getByRole('checkbox', { name: 'NOW/COMP' }));
  expect(latest.grants[0]).toMatchObject({ scope: 'programs', programs: ['now-comp', 'icwp'] });
  expect(screen.queryByText('Choose All Clients or at least one client group.')).not.toBeInTheDocument();
  fireEvent.click(groups().getByRole('checkbox', { name: 'ICWP' }));
  expect(latest.grants[0].programs).toEqual(['now-comp']);
});

it('All Clients covers every group and locks the individual boxes', () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('checkbox', { name: /Kate Example/ }));
  fireEvent.click(groups().getByRole('checkbox', { name: 'GAPP' }));
  fireEvent.click(groups().getByRole('checkbox', { name: 'All Clients' }));
  expect(latest.grants[0]).toMatchObject({ scope: 'all', programs: [] });
  expect(groups().getByRole('checkbox', { name: 'GAPP' })).toBeChecked();
  expect(groups().getByRole('checkbox', { name: 'GAPP' })).toBeDisabled();
  fireEvent.click(groups().getByRole('checkbox', { name: 'All Clients' }));
  expect(latest.grants[0]).toMatchObject({ scope: 'programs', programs: [] });
});

it('marks the unfinished grant when the save was blocked', () => {
  render(<Harness error="Choose All Clients or at least one client group for each assistant with client access." />);
  fireEvent.click(screen.getByRole('checkbox', { name: /Kate Example/ }));
  expect(screen.getByRole('alert')).toHaveTextContent('Choose All Clients or at least one client group.');
});
