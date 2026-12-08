'use client';

import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react';
import { PortalLoadingPanel } from './PortalLoadingPanel';
import { btn, btnIcon } from './buttons';
import styles from './PdfPreviewModal.module.css';

export default function MobilePdfReader({ blobUrl }: { blobUrl: string }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [zoomed, setZoomed] = useState(false);
  const [width, setWidth] = useState(0);
  const [error, setError] = useState(false);
  const [rendering, setRendering] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let closed = false;
    let task: PDFDocumentLoadingTask | undefined;
    async function open() {
      const { getDocument, GlobalWorkerOptions, version } = await import('pdfjs-dist/legacy/build/pdf.mjs');
      if (closed) return;
      const assets = `/pdfjs/${version}/`;
      GlobalWorkerOptions.workerSrc = assets + 'pdf.worker.min.mjs';
      task = getDocument({
        url: blobUrl, cMapUrl: assets + 'cmaps/', standardFontDataUrl: assets + 'standard_fonts/',
        wasmUrl: assets + 'wasm/', iccUrl: assets + 'iccs/',
      });
      const document = await task.promise;
      if (!closed) setPdf(document);
    }
    open().catch(() => { if (!closed) setError(true); });
    return () => {
      closed = true;
      void task?.destroy();
    };
  }, [blobUrl]);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const resize = new ResizeObserver(() => setWidth(element.clientWidth));
    resize.observe(element);
    return () => resize.disconnect();
  }, []);

  useEffect(() => {
    const container = paper.current;
    if (!pdf || !container || !width) return;
    let cancelled = false;
    let task: RenderTask | undefined;
    const canvas = document.createElement('canvas');
    async function draw(doc: PDFDocumentProxy, host: HTMLDivElement) {
      setError(false);
      setRendering(true);
      const page = await doc.getPage(pageNumber);
      if (cancelled) return;
      const natural = page.getViewport({ scale: 1 });
      const cssWidth = width * (zoomed ? 2 : 1);
      const cssHeight = cssWidth * natural.height / natural.width;
      // Bound the backing canvas for tall scans and memory-limited phones.
      const density = Math.min(window.devicePixelRatio || 1, 2, 4096 / Math.max(cssWidth, cssHeight));
      const viewport = page.getViewport({ scale: cssWidth * density / natural.width });
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      canvas.style.width = cssWidth + 'px';
      canvas.style.height = cssHeight + 'px';
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `Page ${pageNumber} of ${doc.numPages}`);
      task = page.render({ canvas, viewport });
      try {
        await task.promise;
      } finally {
        page.cleanup();
      }
      if (cancelled) return;
      host.replaceChildren(canvas);
      scroller.current?.scrollTo(0, 0);
      setRendering(false);
    }
    draw(pdf, container).catch(() => { if (!cancelled) setError(true); });
    return () => {
      cancelled = true;
      task?.cancel();
      canvas.remove();
      canvas.width = canvas.height = 0;
    };
  }, [pdf, pageNumber, width, zoomed]);

  return (
    <>
      <div ref={scroller} className={styles.scroller}>
        {error ? <p role="alert" className={styles.message}>This preview couldn’t be displayed. Open the PDF in a new tab or download it.</p>
          : rendering && <PortalLoadingPanel label="Loading page…" compact />}
        <div ref={paper} className={styles.paper} />
      </div>
      {pdf && (
        <nav className={styles.pager} aria-label="PDF pages">
          <button className={btn} disabled={pageNumber === 1} onClick={() => setPageNumber(pageNumber - 1)}>
            <ChevronLeft size={16} /> Previous
          </button>
          <span aria-live="polite">Page {pageNumber} of {pdf.numPages}</span>
          <button className={btn} disabled={pageNumber === pdf.numPages} onClick={() => setPageNumber(pageNumber + 1)}>
            Next <ChevronRight size={16} />
          </button>
          <button className={`${btn} ${btnIcon}`} aria-label={zoomed ? 'Fit to width' : 'Zoom in'} title={zoomed ? 'Fit to width' : 'Zoom in'} onClick={() => setZoomed(!zoomed)}>
            {zoomed ? <ZoomOut size={18} /> : <ZoomIn size={18} />}
          </button>
        </nav>
      )}
    </>
  );
}
