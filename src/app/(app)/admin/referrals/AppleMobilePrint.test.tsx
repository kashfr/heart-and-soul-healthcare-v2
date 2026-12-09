import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AppleMobilePrint from './AppleMobilePrint';
import type { Referral } from './types';
import { makeCallSheetFile } from './callSheetPdf';

vi.mock('./callSheetPdf', () => ({ makeCallSheetFile: vi.fn() }));
const referrals = [{ id: 'sample' }] as Referral[];
const file = new File(['sample'], 'Call Sheet.pdf', { type: 'application/pdf' });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('prepares the file before the tap and requests native options once per tap', async () => {
  let finish!: (file: File) => void;
  let cancel!: (error: Error) => void;
  vi.mocked(makeCallSheetFile).mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const share = vi.fn(() => new Promise<void>((_, reject) => { cancel = reject; }));
  vi.stubGlobal('navigator', { canShare: () => true, share });
  render(<AppleMobilePrint referrals={referrals} name="Call Sheet" />);
  const button = screen.getByRole('button', { name: 'Print' });
  expect(button).toBeDisabled();
  finish(file);
  await screen.findByText('Choose Print in the share sheet.');
  expect(share).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(share).toHaveBeenCalledWith({ files: [file] });
  fireEvent.click(button);
  expect(share).toHaveBeenCalledTimes(1);
  cancel(new DOMException('Canceled', 'AbortError'));
  await vi.waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  expect(share).toHaveBeenCalledTimes(2);
});

it('offers the browser print command when file sharing is unavailable', async () => {
  vi.stubGlobal('navigator', {});
  render(<AppleMobilePrint referrals={referrals} name="Call Sheet" />);
  await screen.findByText(/open your browser’s Share menu/);
  expect(makeCallSheetFile).not.toHaveBeenCalled();
});
