/**
 * Which desktop app this computer takes: its system (macOS or Windows; any other has no app) and its chip. Chromium
 * says both outright; Safari says neither, so a Mac whose graphics are Intel's or AMD's is an Intel Mac and any other
 * Mac is Apple silicon (the website's download button decides the same way). And whether there is an installer to
 * download at all: only Studio knows which builds it publishes.
 */
export type DesktopSystem = 'mac' | 'win';
export type DesktopArch = 'arm64' | 'x64';

type UAData = { platform?: string; getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string; bitness?: string }> };
const uaData = (): UAData | undefined => (typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { userAgentData?: UAData }).userAgentData);

/** This computer's system, or null when there is no desktop app for it. */
export function desktopSystem(): DesktopSystem | null {
  if (typeof navigator === 'undefined') return null;
  const platform = `${uaData()?.platform ?? ''} ${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase();
  if (/iphone|ipad|android/.test(platform)) return null;
  if (/mac/.test(platform)) return 'mac';
  if (/win/.test(platform)) return 'win';
  return null;
}

/** A Mac's chip, from its graphics. */
function macChip(): DesktopArch {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const renderer = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    return /intel|amd|radeon/i.test(renderer) ? 'x64' : 'arm64';
  } catch {
    return 'arm64';
  }
}

/** The system and chip whose installer this computer takes, or null when there is no desktop app for it. */
export async function desktopBuild(): Promise<{ os: DesktopSystem; arch: DesktopArch } | null> {
  const os = desktopSystem();
  if (!os) return null;
  let arch: DesktopArch | null = null;
  try {
    const values = await uaData()?.getHighEntropyValues?.(['architecture', 'bitness']);
    if (values?.architecture) arch = values.architecture === 'arm' && values.bitness !== '32' ? 'arm64' : 'x64';
  } catch { /* not Chromium */ }
  return { os, arch: arch ?? (os === 'mac' ? macChip() : 'x64') };
}

/** What Studio says of the installer for this computer: whether there is one, and where it is. */
export interface DesktopAvailability {
  available: boolean;
  url?: string;
}

/**
 * Whether this computer has an installer to download, as Studio says of it. Studio names the builds it publishes; a
 * build from source publishes none, and then there is nothing to offer — the upstream's website is not ours to send the
 * person to. A Studio that cannot be reached says the same: no button is better than one that opens another product's
 * page, so a failure here is an absence, not an error to raise.
 */
export async function desktopAvailability(): Promise<DesktopAvailability> {
  const build = await desktopBuild();
  if (!build) return { available: false };
  try {
    /* Studio's own path (the page is served by it), so the address is relative */
    const r = await fetch(`/api/desktop?os=${build.os}&arch=${build.arch}`, { cache: 'no-store' });
    if (!r.ok) return { available: false };
    const said = (await r.json()) as { available?: unknown; url?: unknown };
    if (said?.available !== true) return { available: false };
    return { available: true, url: typeof said.url === 'string' ? said.url : undefined };
  } catch {
    return { available: false };
  }
}
