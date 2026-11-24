/**
 * Satellite windows (P3): the mixer, the scopes and the library can each live in a window of its own. The window
 * opens the same project page with `?scope=satellite&panel=…`; this reads that parameter and asks the app (when it
 * has windows of its own) to open or close one. In a browser there is no second window, and nothing happens.
 */
export type SatellitePanel = 'mixer' | 'scopes' | 'library';

export const SATELLITE_PANELS: readonly SatellitePanel[] = ['mixer', 'scopes', 'library'];

/** The panel a window is dedicated to, or null when it is an ordinary window. */
export function satellitePanelOf(search: string): SatellitePanel | null {
  const query = new URLSearchParams(search);
  if (query.get('scope') !== 'satellite') return null;
  const panel = query.get('panel') ?? '';
  return (SATELLITE_PANELS as readonly string[]).includes(panel) ? panel as SatellitePanel : null;
}

type SatelliteHost = {
  open?: (projectId: string, panel: SatellitePanel) => Promise<{ ok: boolean }>;
  close?: (projectId: string, panel: SatellitePanel) => Promise<{ ok: boolean }>;
};

const hostOf = (): SatelliteHost | undefined => (window as unknown as { openfilmHost?: { satelliteWindow?: SatelliteHost } }).openfilmHost?.satelliteWindow;

/** Whether this build has windows of its own to open a panel in. */
export function canPopOut(): boolean { return Boolean(hostOf()?.open); }

/** Opens the panel in its own window (or brings the open one in front). */
export function openSatellite(projectId: string, panel: SatellitePanel): void {
  void hostOf()?.open?.(projectId, panel)?.catch(() => {});
}

/** Closes the panel's window, when it is open. */
export function closeSatellite(projectId: string, panel: SatellitePanel): void {
  void hostOf()?.close?.(projectId, panel)?.catch(() => {});
}
