import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MobilePdfReader from './MobilePdfReader';

const { getDocument } = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  getDocument, GlobalWorkerOptions: {}, version: 'test',
}));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    constructor(private onResize: () => void) {}
    observe(element: HTMLElement) {
      Object.defineProperty(element, 'clientWidth', { value: 320 });
      element.scrollTo = vi.fn();
      this.onResize();
    }
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('renders the selected page, bounds navigation and releases the document on close', async () => {
  const getPage = vi.fn(async () => ({
    getViewport: () => ({ width: 320, height: 440 }),
    render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
    cleanup: vi.fn(),
  }));
  const destroy = vi.fn();
  getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 3, getPage }), destroy });
  const { unmount } = render(<MobilePdfReader blobUrl="blob:sample" />);
  const previous = await screen.findByRole('button', { name: 'Previous' });
  const next = screen.getByRole('button', { name: 'Next' });
  expect(previous).toBeDisabled();
  for (const number of [1, 2, 3]) {
    if (number > 1) fireEvent.click(next);
    await screen.findByRole('img', { name: `Page ${number} of 3` });
    expect(getPage).toHaveBeenLastCalledWith(number);
  }
  expect(next).toBeDisabled();
  fireEvent.click(previous);
  await screen.findByRole('img', { name: 'Page 2 of 3' });
  unmount();
  expect(destroy).toHaveBeenCalledOnce();
});

it('explains how to open the original if the PDF cannot be decoded', async () => {
  getDocument.mockImplementation(() => { throw new Error('Invalid PDF'); });
  render(<MobilePdfReader blobUrl="blob:invalid" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Open the PDF in a new tab or download it');
  expect(screen.queryByRole('navigation')).toBeNull();
});
