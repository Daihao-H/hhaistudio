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
import type { OldClipGraphics } from '../graphics/upgrade.ts';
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

/* ── M5-1: the old versions a clip's graphics are migrated from ─────────────────── */

/**
 * An old project's page clip, at version **0** — its layers are its `overrides` and nothing else.
 *
 * An ordinary page, with everything the migration has to carry across:
 *   - a **title**: its words, its place and turn, its scale, its own name on the element, and the **keyframes** the
 *     person gave it (its `anim` channels);
 *   - a **card** nothing was set on at all — the defaults;
 *   - a **picture**, with CSS the model does not own (its rounded corner);
 *   - a **paragraph**, the second match of its selector;
 *   - the clip's **own entry** — its fades, the transition between it and its neighbours. It has no address: it is
 *     the clip's, not a layer's.
 */
export function legacyClipV0(): OldClipGraphics {
  return {
    overrides: [
      { fade: [0.5, 0.25] },
      {
        at: '#title', text: 'Hello there',
        style: { fontSize: '64px', color: '#ffffff', letterSpacing: '2px', opacity: 0.9 },
        t: [12, -8], s: 1.5, r: 15,
        attrs: { 'data-layer-name': 'Main title' },
        anim: { opacity: { keys: [[0, 0], [1, 1]], easing: 'easeInOut' } },
      },
      { at: '#card' },
      { at: '.logo', src: 'assets/logo.png', style: { borderRadius: '8px' } },
      { at: 'body > p', n: 2, text: 'Second one', style: { fontSize: '24px' } },
    ],
  };
}

/**
 * The same clip, as an M4 build wrote it: a **scene file**, at version **1** (`serializeScene`'s text).
 *
 * The model is the one the old overrides read into (so both old versions migrate to the same scene): the title's
 * words, look, transform, name and keyframes; the card's defaults; the picture's resource and its own CSS; the
 * paragraph's second match.
 */
export function legacyClipV1(): OldClipGraphics {
  return {
    scene: JSON.stringify({
      version: 1,
      layers: [
        {
          id: '#title',
          target: { at: '#title' },
          type: 'text',
          name: 'Main title',
          visible: true,
          locked: false,
          transform: {
            x: 12, y: -8, scaleX: 1.5, scaleY: 1.5, uniformScale: true, rotation: 15,
            anchorX: 0.5, anchorY: 0.5, opacity: 0.9,
          },
          appearance: { fill: { color: '#ffffff' }, strokes: [], shadows: [] },
          text: { content: 'Hello there', fontSize: 64, letterSpacing: 2, color: '#ffffff' },
          anim: { opacity: { keys: [[0, 0], [1, 1]], easing: 'easeInOut' } },
        },
        {
          id: '#card',
          target: { at: '#card' },
          type: 'shape',
          name: '#card',
          visible: true,
          locked: false,
          transform: transform(),
          appearance: { strokes: [], shadows: [] },
        },
        {
          id: '.logo',
          target: { at: '.logo' },
          type: 'image',
          name: '.logo',
          visible: true,
          locked: false,
          transform: transform(),
          appearance: { strokes: [], shadows: [] },
          text: { content: '' },
          resource: 'assets/logo.png',
          extra: { borderRadius: '8px' },
        },
        {
          id: 'body > p#2',
          target: { at: 'body > p', n: 2 },
          type: 'text',
          name: 'body > p#2',
          visible: true,
          locked: false,
          transform: transform(),
          appearance: { strokes: [], shadows: [] },
          text: { content: 'Second one', fontSize: 24 },
        },
      ],
    }),
  };
}

/**
 * An old film's track with a **bare overlap** — two shots whose places touch, and nothing written about the overlap.
 *
 * The runtime fades it itself (`film-doc`'s `autoCrossfadeFades`): the older project's automatic crossfade. It is
 * read from the places alone; nothing in the graphics migration writes it.
 */
export function legacyAutoCrossfadeTrack(): { at: number; end: number }[] {
  return [{ at: 0, end: 4 }, { at: 3.5, end: 8 }];
}
