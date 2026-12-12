/**
 * The windows a person can see, for the top bar's recorder: the worker records an area of the screen, so recording a
 * window means recording the area that window is in (main.mjs asks, the page lists them).
 *
 * Windows itself is asked through Windows PowerShell and Win32 (no dependency of ours): visible, titled, top-level
 * windows, with the frame the person sees (`DWMWA_EXTENDED_FRAME_BOUNDS`, which leaves out the invisible resize
 * border). The script makes its own process per-monitor DPI aware first, so the rectangle is in the same physical
 * pixels the worker records, not DIPs.
 */
import { execFile } from 'node:child_process';

/** How long the list may take before the panel says it could not be read (ms). */
export const WINDOW_LIST_TIMEOUT_MS = 6000;

/** The PowerShell that asks Win32 for the windows (its output: `hwnd \t x \t y \t w \t h \t title` a line). */
export const WINDOW_LIST_SCRIPT = `Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class HHWindowList {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out RECT rect, int size);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  public static string List() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
    StringBuilder said = new StringBuilder();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      if (GetWindow(h, 4) != IntPtr.Zero) return true;
      int length = GetWindowTextLength(h);
      if (length <= 0 || length > 300) return true;
      StringBuilder title = new StringBuilder(length + 1);
      if (GetWindowText(h, title, title.Capacity) <= 0) return true;
      StringBuilder kind = new StringBuilder(128);
      if (GetClassName(h, kind, kind.Capacity) > 0) {
        string c = kind.ToString();
        if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd" || c == "Windows.UI.Core.CoreWindow") return true;
      }
      RECT rect;
      if (DwmGetWindowAttribute(h, 9, out rect, Marshal.SizeOf(typeof(RECT))) != 0 && !GetWindowRect(h, out rect)) return true;
      int w = rect.Right - rect.Left;
      int hgt = rect.Bottom - rect.Top;
      if (w < 32 || hgt < 32) return true;
      said.Append(h.ToInt64()).Append('\\t').Append(rect.Left).Append('\\t').Append(rect.Top).Append('\\t').Append(w).Append('\\t').Append(hgt).Append('\\t')
          .Append(title.ToString().Replace('\\t', ' ').Replace('\\r', ' ').Replace('\\n', ' ')).Append('\\n');
      return true;
    }, IntPtr.Zero);
    return said.ToString();
  }
}
'@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[HHWindowList]::List()`;

/**
 * The lines the script prints, as windows: an id (its handle), the title, and the rectangle in physical pixels.
 * A line without a handle, a title or a real size is not a window worth offering.
 * @param {string} text
 * @returns {Array<{id: string, title: string, region: {x: number, y: number, w: number, h: number}}>}
 */
export function parseWindowList(text) {
  /** @type {Map<string, {id: string, title: string, region: {x: number, y: number, w: number, h: number}}>} */
  const seen = new Map();
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const cells = line.split('\t');
    if (cells.length < 6) continue;
    const [id, x, y, w, h, ...rest] = cells;
    const title = rest.join(' ').trim();
    const region = { x: Number(x), y: Number(y), w: Number(w), h: Number(h) };
    if (!/^\d+$/.test(id.trim()) || !title) continue;
    if (![region.x, region.y, region.w, region.h].every(Number.isFinite)) continue;
    if (region.w < 32 || region.h < 32) continue;
    if (!seen.has(id.trim())) seen.set(id.trim(), { id: id.trim(), title: title.slice(0, 200), region });
  }
  return [...seen.values()].sort((a, b) => a.title.localeCompare(b.title));
}

const runPowerShell = (script, timeoutMs) => new Promise((resolve) => {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, windowsHide: true,
  }, (error, stdout) => resolve(error ? null : String(stdout ?? '')));
});

/**
 * The windows that can be recorded now. `{ok: false, reason: 'platform'}` off Windows, `'windows'` when the list
 * could not be read: the panel says so and leaves the window choice out rather than offering the whole screen.
 * @param {{run?: (script: string, timeoutMs: number) => Promise<string | null>, platform?: NodeJS.Platform, timeoutMs?: number}} [options]
 * @returns {Promise<{ok: true, windows: Array<{id: string, title: string, region: {x: number, y: number, w: number, h: number}}>} | {ok: false, reason: 'platform' | 'windows'}>}
 */
export async function listWindows({ run = runPowerShell, platform = process.platform, timeoutMs = WINDOW_LIST_TIMEOUT_MS } = {}) {
  if (platform !== 'win32') return { ok: false, reason: 'platform' };
  const text = await run(WINDOW_LIST_SCRIPT, timeoutMs).catch(() => null);
  if (typeof text !== 'string') return { ok: false, reason: 'windows' };
  return { ok: true, windows: parseWindowList(text) };
}
