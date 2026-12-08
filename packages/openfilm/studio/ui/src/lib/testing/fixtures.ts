/**
 * Shared test fixtures for the timeline, keyframes, effects and graphics work (plan M0-4).
 *
 * Times are film milliseconds; a clip's `inMs` is its source in point in source milliseconds. The factories return
 * fresh mutable objects so a test can change one without touching another, and nothing here reads a user's home,
 * the document or the DOM.
 */
import { defaultTransform, type Transform } from '../animation/types.ts';
import type { EffectChain } from '../effects/model.ts';
import type { GraphicLayer, GraphicScene } from '../graphics/scene.ts';
import type { PlacementClip, PlacementTrack } from '../timeline/placement.ts';

export function track(
  index: number,
  role: PlacementTrack['role'] = 'video',
  opts: { locked?: boolean } = {},
): PlacementTrack {
  return { index, role, ...(opts.locked ? { locked: true } : {}) };
}

export function clip(
  id: string,
  trackIndex: number,
  startMs: number,
  endMs: number,
  opts: Partial<Pick<PlacementClip, 'inMs' | 'speed' | 'still'>> = {},
): PlacementClip {
  return { id, track: trackIndex, startMs, endMs, ...opts };
}

/**
 * Three lanes: V2 (index 0, empty), V1 (index 1, two shots) and A1 (index 2, one sound). The picture's lowest lane
 * is V1, as film.html's main track is.
 */
export function placementModel(): { tracks: PlacementTrack[]; clips: PlacementClip[] } {
  return {
    tracks: [track(0, 'video'), track(1, 'video'), track(2, 'audio')],
    clips: [
      clip('v1', 1, 0, 4000),
      clip('v2', 1, 6000, 10000),
      clip('a1', 2, 0, 8000, { inMs: 0 }),
    ],
  };
}

export function transform(overrides: Partial<Transform> = {}): Transform {
  return defaultTransform(overrides);
}

export function graphicLayer(id: string, overrides: Partial<GraphicLayer> = {}): GraphicLayer {
  return {
    id,
    type: 'text',
    name: id,
    visible: true,
    locked: false,
    transform: transform(),
    appearance: { strokes: [], shadows: [] },
    text: { content: '' },
    ...overrides,
  };
}

export function graphicScene(layers: readonly GraphicLayer[]): GraphicScene {
  return { version: 1, layers: layers.map((layer) => ({ ...layer })) };
}

export function effectChain(ids: readonly string[], effectId = 'color.exposure'): EffectChain {
  return {
    effects: ids.map((id) => ({ id, effectId, params: {}, enabled: true })),
  };
}
