import React from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FaxCenterPage from './page';

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock('@/lib/authedFetch', () => ({ authedFetch: fetchMock }));
vi.mock('@/components/AuthProvider', () => ({ useEffectiveUser: () => ({ uid: 'admin1', role: 'admin' }) }));
vi.mock('@/components/SettingsProvider', () => ({ useSettings: () => ({ ready: true, settings: { fax: { enabled: true, userUids: [] } } }) }));
vi.mock('./PpotInbox', () => ({ default: () => null }));
vi.mock('./RoiSection', () => ({ default: () => null }));
vi.mock('./PpotRequestModal', () => ({ default: () => null }));
vi.mock('@/components/PdfPreviewModal', () => ({ default: ({ title }: { title: string }) => <div>Preview of {title}</div> }));

const draft = {
  id: 'draft1', recipientName: 'Medical Records', recipientOrg: 'Test Clinic', toNumber: '(404) 555-0100',
  regarding: 'ZZ Test Client', note: 'Please see attached.', includeCover: true,
  attachments: [{ id: 'aaaaaaaaaaaaaaaa', fileName: 'Letter.pdf', size: 1000 }],
  createdBy: 'admin1', createdByName: 'Test Admin', createdAt: '2026-11-30T03:00:00Z', updatedByName: 'Test Admin', updatedAt: '2026-11-30T03:00:00Z',
};

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.confirm = vi.fn(() => true);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
    if (url === '/api/fax/drafts') return { ok: true, json: async () => ({ drafts: [draft] }) };
    if (url === '/api/fax/drafts/draft1' && options?.method === 'PUT') return { ok: true, status: 200, json: async () => ({ draft: { ...draft, updatedAt: '2026-11-30T04:00:00Z' } }) };
    if (url === '/api/fax/drafts/draft1/send') return { ok: true, status: 200, json: async () => ({ fax: { id: 'fax1', recipientName: 'Medical Records', recipientOrg: 'Test Clinic', toNumber: '4045550100', regarding: 'ZZ Test Client', fileName: 'Letter.pdf', pages: 2, includeCover: true, sentStatus: 'In Progress', faxDetailsId: '1', attempts: 1, archived: false } }) };
    if (url === '/api/fax') return { ok: true, json: async () => ({ faxes: [], configured: true, returnFax: '4705550100' }) };
    return { ok: true, json: async () => ({}) };
  });
});

it('lists drafts and reopens one with the number saved but the confirmation blank', async () => {
  render(<FaxCenterPage />);
  expect(await screen.findByText('Drafts (1)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Open to Send/ }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByDisplayValue('Medical Records')).toBeInTheDocument();
  expect(within(dialog).getByDisplayValue('(404) 555-0100')).toBeInTheDocument();
  expect(within(dialog).getByPlaceholderText("Retype, don't paste")).toHaveValue('');
  expect(within(dialog).getByText('Letter.pdf')).toBeInTheDocument();
});

it('will not send a draft until the number is typed again', async () => {
  render(<FaxCenterPage />);
  fireEvent.click(await screen.findByRole('button', { name: /Open to Send/ }));
  fireEvent.click(screen.getByRole('button', { name: /Send Fax/ }));
  expect(await screen.findByText('Type the fax number again to confirm it.')).toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/send'))).toBe(false);
});

it('saves edits (keeping the saved PDF) before sending, then drops the draft from the list', async () => {
  render(<FaxCenterPage />);
  fireEvent.click(await screen.findByRole('button', { name: /Open to Send/ }));
  fireEvent.change(screen.getByPlaceholderText("Retype, don't paste"), { target: { value: '4045550100' } });
  fireEvent.click(screen.getByRole('button', { name: /Send Fax/ }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  const put = fetchMock.mock.calls.find(([, o]) => o?.method === 'PUT');
  expect(JSON.parse(put![1].body)).toMatchObject({ toNumber: '(404) 555-0100', attachments: [{ keep: 'aaaaaaaaaaaaaaaa' }] });
  expect(JSON.parse(put![1].body)).not.toHaveProperty('confirmNumber');
  const send = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/send'));
  expect(JSON.parse(send![1].body)).toEqual({ confirmNumber: '(404) 555-0100' });
  expect(screen.queryByText('Drafts (1)')).not.toBeInTheDocument();
});

it('saves a new fax as a draft without asking for the number twice', async () => {
  fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
    if (url === '/api/fax/drafts' && options?.method === 'POST') return { ok: true, status: 200, json: async () => ({ draft: { ...draft, id: 'draft2', attachments: [] } }) };
    if (url === '/api/fax/drafts') return { ok: true, json: async () => ({ drafts: [] }) };
    return { ok: true, json: async () => ({ faxes: [], configured: true }) };
  });
  render(<FaxCenterPage />);
  fireEvent.click(await screen.findByRole('button', { name: /Send a Fax/ }));
  fireEvent.change(screen.getByPlaceholderText('e.g. Dr. Anita Patel'), { target: { value: 'Medical Records' } });
  fireEvent.click(screen.getByRole('button', { name: /Save Draft/ }));
  expect(await screen.findByText(/Draft saved/)).toBeInTheDocument();
  expect(await screen.findByText('Drafts (1)')).toBeInTheDocument();
});

it('previews the whole fax from the window without sending or saving anything', async () => {
  const base = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
    if (url === '/api/fax/preview') return { ok: true, status: 200, blob: async () => new Blob(['%PDF-'], { type: 'application/pdf' }) };
    return base(url, options);
  });
  render(<FaxCenterPage />);
  fireEvent.click(await screen.findByRole('button', { name: /Open to Send/ }));
  fireEvent.click(screen.getByRole('button', { name: /Preview Fax/ }));
  expect(await screen.findByText('Preview of Preview: Fax to Medical Records, Test Clinic')).toBeInTheDocument();
  const call = fetchMock.mock.calls.find(([u]) => u === '/api/fax/preview');
  expect(JSON.parse(call![1].body)).toMatchObject({ draftId: 'draft1', includeCover: true, attachments: [{ keep: 'aaaaaaaaaaaaaaaa' }] });
  expect(JSON.parse(call![1].body)).not.toHaveProperty('confirmNumber');
  expect(fetchMock.mock.calls.some(([u, o]) => String(u).endsWith('/send') || o?.method === 'PUT')).toBe(false);
});

it('asks for a PDF before previewing an empty fax', async () => {
  render(<FaxCenterPage />);
  fireEvent.click(await screen.findByRole('button', { name: /Send a Fax/ }));
  fireEvent.click(screen.getByRole('button', { name: /Preview Fax/ }));
  expect(await screen.findByText('Add at least one PDF to preview the fax.')).toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([u]) => u === '/api/fax/preview')).toBe(false);
});
