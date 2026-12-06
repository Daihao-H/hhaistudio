/**
 * M3-1 white balance from a picked screen colour.
 *
 * The only picker available in Studio today is the browser's `EyeDropper` (components/ColorPicker.tsx), which reads a
 * screen pixel, not a frame from the preview. This module keeps that reading honest: it turns a sampled sRGB hex into
 * the two neutral primary parameters the effect already has. No frame is decoded here, no document is written, and
 * the maths is pure so the same numbers can be tested without a browser.
 *
 * The formula is deliberately small enough to explain in the UI: red minus blue drives temperature, green against the
 * red/blue average drives tint, each scaled so a fully saturated channel reaches ±100. A perfect neutral grey writes
 * zero, so a neutral pick returns the effect's defaults and is not a colour change in disguise.
 */
import type { EffectParamPatch } from './model.ts';

export type WhiteBalance = { temperature: number; tint: number };

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const round = (v: number): number => Math.round(v * 1000) / 1000;

/** Read `#rgb` or `#rrggbb` (with or without the leading `#`), or return null for anything else. */
export function whiteBalanceOf(hex: string): WhiteBalance | null {
  const text = typeof hex === 'string' ? hex.trim().replace(/^#/, '') : '';
  if (!/^(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(text)) return null;
  const raw = text.length === 3
    ? text.split('').map((ch) => ch + ch).join('')
    : text;
  const r = parseInt(raw.slice(0, 2), 16) / 255;
  const g = parseInt(raw.slice(2, 4), 16) / 255;
  const b = parseInt(raw.slice(4, 6), 16) / 255;
  return {
    temperature: round(clamp((r - b) * 200, -100, 100)),
    tint: round(clamp((g - (r + b) / 2) * 200, -100, 100)),
  };
}

/** The two primary-correction parameters a picked screen colour writes, or null when the hex is unreadable. */
export function whiteBalancePatchOf(hex: string): EffectParamPatch | null {
  const balance = whiteBalanceOf(hex);
  return balance ? { temperature: balance.temperature, tint: balance.tint } : null;
}
