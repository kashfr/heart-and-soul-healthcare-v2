'use client';

import { useEffect, useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import { btnPrimary } from '@/components/buttons';
import type { Referral } from './types';

export function isAppleMobileBrowser() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

type Prepared = { referrals: Referral[]; name: string; file: File | null };
const browserPrintHint = 'To print this preview, open your browser’s Share menu and choose Print.';

export default function AppleMobilePrint({ referrals, name }: { referrals: Referral[]; name: string }) {
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [sharing, setSharing] = useState(false);
  const [shareFailed, setShareFailed] = useState(false);
  const pendingShare = useRef(false);
  const current = prepared?.referrals === referrals && prepared.name === name ? prepared : null;

  useEffect(() => {
    let active = true;
    async function prepare() {
      if (!navigator.canShare || !navigator.share) return null;
      const { makeCallSheetFile } = await import('./callSheetPdf');
      if (!active) return null;
      const file = await makeCallSheetFile(referrals, name);
      return navigator.canShare({ files: [file] }) ? file : null;
    }
    prepare().catch(() => null).then(file => {
      if (active) setPrepared({ referrals, name, file });
    });
    return () => { active = false; };
  }, [referrals, name]);

  async function showPrintOptions() {
    if (!current?.file || pendingShare.current) return;
    pendingShare.current = true;
    setSharing(true);
    setShareFailed(false);
    try {
      // iOS needs the share request in the tap itself. The PDF is already ready.
      await navigator.share({ files: [current.file] });
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) setShareFailed(true);
    } finally {
      pendingShare.current = false;
      setSharing(false);
    }
  }

  if (current && !current.file) return <span role="status">{browserPrintHint}</span>;
  return (
    <>
      <span role="status" style={{ fontSize: 13 }}>
        {shareFailed ? browserPrintHint : current ? 'Choose Print in the share sheet.' : 'Preparing call sheets…'}
      </span>
      <button type="button" className={btnPrimary} disabled={!current?.file || sharing} onClick={showPrintOptions}>
        <Printer size={15} /> Print
      </button>
    </>
  );
}
