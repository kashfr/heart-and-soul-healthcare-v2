'use client';

import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { backdropDismiss } from '@/lib/backdropDismiss';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { btn } from '@/components/buttons';
import { Download, ExternalLink, X } from 'lucide-react';
import { authedFetch } from '@/lib/authedFetch';
import MobilePdfReader from './MobilePdfReader';
import styles from './PdfPreviewModal.module.css';

const mobileReaderQuery = '(max-width: 1024px), (any-pointer: coarse)';
function subscribeViewport(onChange: () => void) {
  const media = window.matchMedia(mobileReaderQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

type Source = { url?: string; blob?: Blob };
type Preview = { source: Source; blobUrl: string; fileName: string } | { source: Source; error: string };

/** Both readers and the original-file links share one authenticated download. */
export default function PdfPreviewModal({ title, url, blob, onClose }: Source & { title: string; onClose: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const useMobileReader = useSyncExternalStore(subscribeViewport, () => window.matchMedia(mobileReaderQuery).matches, () => false);
  const current = preview?.source.url === url && preview?.source.blob === blob ? preview : null;
  const blobUrl = current && 'blobUrl' in current ? current.blobUrl : null;

  useEffect(() => {
    const controller = new AbortController();
    let made: string | undefined;
    async function load() {
      let bytes = blob;
      let fileName = blob instanceof File && blob.name ? blob.name : 'document.pdf';
      if (!bytes) {
        if (!url) throw new Error('Could not open the document.');
        const res = await authedFetch(url, { signal: controller.signal });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `Request failed (${res.status}).`);
        }
        fileName = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || fileName;
        bytes = await res.blob();
      }
      if (controller.signal.aborted) return;
      made = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      setPreview({ source: { url, blob }, blobUrl: made, fileName });
    }
    load().catch(err => {
      if (!controller.signal.aborted) setPreview({ source: { url, blob }, error: err instanceof Error ? err.message : 'Could not open the document.' });
    });
    return () => {
      controller.abort();
      if (made) URL.revokeObjectURL(made);
    };
  }, [url, blob]);

  useEffect(() => {
    const trigger = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = overflow;
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className={styles.backdrop} {...backdropDismiss(onClose)}>
      <div className={styles.dialog} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className={styles.header}>
          <strong className={styles.title} title={title}>{title}</strong>
          {current && 'blobUrl' in current && (
            <>
              <a href={current.blobUrl} download={current.fileName} className={btn} aria-label="Download" title="Download">
                <Download size={16} /><span>Download</span>
              </a>
              <a href={current.blobUrl} target="_blank" rel="noopener noreferrer" className={btn} aria-label="Open in new tab" title="Open in new tab">
                <ExternalLink size={16} /><span>Open in new tab</span>
              </a>
            </>
          )}
          <button ref={closeButton} onClick={onClose} className={styles.close} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className={styles.body}>
          {current && 'error' in current ? (
            <p role="alert" className={styles.message}>{current.error}</p>
          ) : blobUrl ? (
            useMobileReader
              ? <MobilePdfReader key={blobUrl} blobUrl={blobUrl} />
              : <iframe src={blobUrl} title={title} className={styles.frame} />
          ) : (
            <PortalLoadingPanel label="Loading document preview…" compact />
          )}
        </div>
      </div>
    </div>
  );
}
