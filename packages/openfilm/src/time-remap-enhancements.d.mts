import type { ClipTimeRemap } from './time-remap.mjs';

export interface TimeRemapPreset {
  id: 'linear' | 'easeInSlowToFast' | 'easeOutFastToSlow' | 'sCarpet' | 'freezeHold';
  label: string;
  description: string;
}

export declare const TIME_REMAP_PRESETS: readonly TimeRemapPreset[];
export declare function applyTimeRemapPreset(value: unknown, presetId: string, sourceLength: number, outputLength?: number): ClipTimeRemap;
export declare function smoothTimeRemapHandles(
  value: unknown,
  sourceLength: number,
  options?: { handleRatio?: number },
): ClipTimeRemap;
export declare function moveTimeRemapPoints(
  value: unknown,
  ids: readonly string[],
  deltaOutTime: number,
  deltaSrcTime: number,
  sourceLength: number,
): ClipTimeRemap;
