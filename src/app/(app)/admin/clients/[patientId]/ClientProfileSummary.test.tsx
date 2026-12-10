import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { AllergySummary, ProfileField, ProfileSections } from './ClientProfileSummary';

afterEach(cleanup);

it('keeps allergens, reactions and verification status visible while folding the notes', () => {
  const { container } = render(<AllergySummary available entry="DRUG: Example A (rash). FOOD: Example B. Source: Intake form. RN TO VERIFY: Additional entry." />);
  const toggle = container.querySelector('summary')!;
  expect(toggle).toHaveTextContent('Example A (rash)');
  expect(toggle).toHaveTextContent('Example B');
  expect(toggle).toHaveTextContent('Verification notes');
  expect(toggle).not.toHaveTextContent('Intake form');
  fireEvent.click(toggle);
  expect(container.querySelector('details')).toHaveAttribute('open');
  expect(screen.getByText(/Source: Intake form/)).toHaveTextContent('RN TO VERIFY: Additional entry.');
});

it('preserves unlabeled records and allergy categories written after a source note', () => {
  const { container, rerender } = render(<AllergySummary available entry="Patient reported a rash, trigger uncertain." />);
  expect(container).toHaveTextContent('Patient reported a rash, trigger uncertain.');
  rerender(<AllergySummary available entry="Drug: Example. Source: Intake. Food: Other example." />);
  expect(container.querySelector('details')).toBeNull();
  expect(container).toHaveTextContent('Other example.');
  rerender(<AllergySummary available />);
  expect(container).toHaveTextContent('Not documented');
  rerender(<AllergySummary available={false} />);
  expect(container).toHaveTextContent('Record unavailable');
});

it('switches sections and retains the full field and contact edits', () => {
  const long = 'A long instruction. '.repeat(18).trim();
  render(<ProfileSections clinical={<dl><ProfileField label="Instructions" value={long} /></dl>}
    contacts={<input aria-label="Contact" />} />);
  const clinical = screen.getByRole('button', { name: 'Clinical profile' });
  const contacts = screen.getByRole('button', { name: 'Care team & contacts' });
  expect(screen.queryByRole('button', { name: 'Client details' })).toBeNull();
  fireEvent.click(contacts);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Draft edit' } });
  fireEvent.click(clinical);
  expect(contacts).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(screen.getByLabelText('Show or hide full instructions'));
  expect(screen.getByText(long, { selector: 'details > div' })).toBeVisible();
  fireEvent.click(contacts);
  expect(screen.getByRole('textbox')).toHaveValue('Draft edit');
});
