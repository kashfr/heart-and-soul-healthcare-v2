/**
 * Render test for the parameters question on a dose card (Medications tab).
 *
 * A dose the nurse gave keeps the "I checked the parameters" checkbox. A dose
 * someone else gave (family, proxy, the client) asks whether the parameters
 * were checked, and "No, Not Checked" is a complete answer that needs no
 * reading. Before this, the only choice was a checkbox the nurse could not
 * truthfully tick, so the note could not be submitted.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { useForm } from 'react-hook-form';
import type { FormValues } from '../types';
import { clearMarAdmin, getAllMarAdmin } from './marAdminStore';
import { doseMarkGaps } from '@/lib/marMarkGaps';

const PARAMS = 'Give only if SBP less than 120. Check BP before each dose';

vi.mock('@/lib/firebase', () => ({ db: {}, auth: {}, storage: {} }));
vi.mock('@/lib/mar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/mar')>();
  return {
    ...actual,
    getMarOrdersStrict: vi.fn(async () => [
      {
        id: 'o1',
        patientId: 'p1',
        medName: 'Midodrine',
        dose: '5',
        units: 'mg',
        route: 'PO (by mouth)',
        frequencyLabel: 'Once daily',
        scheduledTimes: ['09:00'],
        isPRN: false,
        indication: 'Low blood pressure',
        parameters: PARAMS,
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
      },
    ]),
    getAdministrationsForDay: vi.fn(async () => []),
    subscribeStagedChanges: vi.fn(() => () => {}),
  };
});
vi.mock('./MedChart', () => ({ default: () => null }));
vi.mock('./MedChangeRequestModal', () => ({ default: () => null }));

import FormPageFive from './FormPageFive';

function Harness() {
  const formRef = useRef<HTMLFormElement>(null!);
  const { register, watch, setValue, control } = useForm<FormValues>({
    defaultValues: {
      patientId: 'p1',
      q3_clientName: 'ZZ Test Client',
      q6_dateofService: '2026-11-28',
      q7_shiftStart: '08:00',
    } as unknown as FormValues,
  });
  return (
    <form ref={formRef}>
      <FormPageFive
        formRef={formRef}
        register={register}
        watch={watch}
        setValue={setValue}
        control={control}
        errors={{}}
        credential="LPN"
        isEditMode={false}
        clientRequiresMar
        getNoteId={() => 's1'}
      />
    </form>
  );
}

// Marking a dose moves its card into the collapsed "documented today" list,
// so open that list to keep working on the card.
async function markGiven() {
  fireEvent.click(await screen.findByRole('button', { name: 'Given' }));
  fireEvent.click(await screen.findByRole('button', { name: /scheduled dose documented today/ }));
}

const onlyMark = () => getAllMarAdmin().filter((m) => m.status)[0];

describe('FormPageFive: parameters question on a dose card', () => {
  beforeEach(() => clearMarAdmin());

  it('lets a family-given dose be recorded as "not checked" with no reading', async () => {
    render(<Harness />);
    await markGiven();

    // The nurse's own dose: the checkbox and the reading are both required.
    expect(screen.getByLabelText('Parameters checked before Midodrine dose')).toBeTruthy();
    expect(screen.getByLabelText('Reading checked against Midodrine parameters')).toBeTruthy();

    // Someone else gave it: the checkbox is replaced by the question.
    fireEvent.change(screen.getByDisplayValue('Nurse (Me)'), { target: { value: 'family' } });
    const question = await screen.findByLabelText('Whether the parameters were checked before Midodrine dose');
    expect(screen.queryByLabelText('Parameters checked before Midodrine dose')).toBeNull();
    expect((question as HTMLSelectElement).required).toBe(true);
    expect((question as HTMLSelectElement).value).toBe('');

    fireEvent.change(screen.getByPlaceholderText('e.g., Jane Doe (daughter)'), { target: { value: 'Myra' } });
    fireEvent.change(question, { target: { value: 'no' } });

    await waitFor(() => expect(onlyMark().parametersNotChecked).toBe(true));
    expect(onlyMark().parametersChecked).toBe(false);
    // No reading is asked for, and the mark passes the submit gate.
    expect(screen.queryByLabelText('Reading checked against Midodrine parameters')).toBeNull();
    expect(screen.getByText('The MAR will show that the parameters were not checked before this dose.')).toBeTruthy();
    expect(doseMarkGaps(onlyMark())).toEqual([]);
  });

  it('still asks for the reading when a family-given dose was checked', async () => {
    render(<Harness />);
    await markGiven();
    fireEvent.change(screen.getByDisplayValue('Nurse (Me)'), { target: { value: 'family' } });
    fireEvent.change(await screen.findByLabelText('Whether the parameters were checked before Midodrine dose'), {
      target: { value: 'yes' },
    });
    await waitFor(() => expect(onlyMark().parametersChecked).toBe(true));
    expect(screen.getByLabelText('Reading checked against Midodrine parameters')).toBeTruthy();
  });

  it('clears the answer when the dose is switched back to the nurse', async () => {
    render(<Harness />);
    await markGiven();
    fireEvent.change(screen.getByDisplayValue('Nurse (Me)'), { target: { value: 'family' } });
    fireEvent.change(await screen.findByLabelText('Whether the parameters were checked before Midodrine dose'), {
      target: { value: 'no' },
    });
    fireEvent.change(screen.getByDisplayValue('Family Member'), { target: { value: 'nurse' } });
    const box = (await screen.findByLabelText('Parameters checked before Midodrine dose')) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(doseMarkGaps(onlyMark())).toContain(
      'Midodrine: confirm the parameters were checked before the dose was given',
    );
  });
});
