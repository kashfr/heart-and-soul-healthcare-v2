import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ClientPhones } from './ClientPhones';

describe('ClientPhones', () => {
  it('says so when no number is on file', () => {
    render(<ClientPhones />);
    expect(screen.getByText('No phone number on file')).toBeTruthy();
  });

  it('shows a lone primary number as a tap-to-call link without a label', () => {
    render(<ClientPhones primary="(555) 010-2030" />);
    const link = screen.getByRole('link', { name: '(555) 010-2030' });
    expect(link.getAttribute('href')).toBe('tel:5550102030');
    expect(screen.queryByText(/Primary/)).toBeNull();
  });

  it('labels both numbers when a secondary is on file', () => {
    render(<ClientPhones primary="(555) 010-2030" secondary="(555) 010-4050" />);
    expect(screen.getByText(/Primary/)).toBeTruthy();
    expect(screen.getByText(/Secondary/)).toBeTruthy();
    expect(screen.getByRole('link', { name: '(555) 010-4050' }).getAttribute('href')).toBe('tel:5550104050');
  });
});
