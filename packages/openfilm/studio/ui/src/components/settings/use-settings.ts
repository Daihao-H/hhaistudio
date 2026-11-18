import React from 'react';
import { studioHost } from '../../lib/host';
import type { SettingsSection } from './SettingsModal';

/**
 * The card to open over a section, asked for from somewhere else (the audio workbench: "Settings → Services → Local
 * services"). It is asked for before the settings open and taken by the section when it opens, so the way in is the
 * one that is already there — no navigation of its own.
 */
let asked: string | null = null;

export function askSettingsCard(card: string): void {
  asked = card;
}

/** The card asked for, if any; taken, so that opening the settings again does not open it again. */
export function takeSettingsCard(): string | null {
  const card = asked;
  asked = null;
  return card;
}

/** Both editor and launcher follow the native Settings command; each page has its own dialog. */
export function useSettings() {
  const [section, setSection] = React.useState<SettingsSection | null>(null);
  React.useEffect(() => studioHost?.settings?.onOpen(() => setSection('general')), []);
  return [section, setSection] as const;
}
