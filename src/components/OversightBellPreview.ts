'use client';

import { createContext } from 'react';

export interface OversightBellPreview {
  recipient: { id: string; name: string };
  reminders: { id: string; text: string; href: string }[];
}

export const OpenOversightBellPreview = createContext<((preview: OversightBellPreview) => void) | null>(null);
