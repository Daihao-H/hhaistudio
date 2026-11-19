// @ts-check
/**
 * How long a local run may take, in seconds: the hot figure once that model has loaded on this computer, the cold one
 * before it. This is the outer limit of a generation request (studio/server/local-models.mjs); the engine's own limit
 * (studio/server/get.mjs) is set from it so it never fires first, and Breeze's speech timeout is the same figure.
 *
 * Cold runs load gigabytes of weights before they make anything: music and sound effects take the longest (900 s), and
 * a voice engine the least (600 s). Breeze TTS 2 keeps its own 900 s floor — lowering it for a `tts` verb would make
 * voice-overs easier to cut off than they are today.
 */

/** The limit once the model has loaded here. */
export const HOT_LIMIT = /** @type {Record<string, number>} */ ({ tts: 300, clon: 300, sfx: 300, music: 300 });
/** The limit the first time it is loaded here. */
export const COLD_LIMIT = /** @type {Record<string, number>} */ ({ tts: 600, clon: 600, sfx: 900, music: 900 });
/** A run that hits its limit may be waited on: each wait adds this much. */
export const EXTEND_SECONDS = 600;
/** After this many waits it fails, and the memory it held is let go. */
export const EXTEND_MAX = 2;
/** Breeze TTS 2's own floor, which a `tts` run must never go below. */
export const BREEZE_FLOOR = 900;

/**
 * The limit of one run, in seconds.
 * @param {string} verb @param {boolean} cold
 */
export function limitFor(verb, cold) {
  return (cold ? COLD_LIMIT[verb] : HOT_LIMIT[verb]) ?? HOT_LIMIT.sfx;
}

/**
 * The limit of one run, with Breeze's floor kept: `Math.max(900 when Breeze, limitFor(verb, cold))`, so a cold voice run
 * is never shorter than the 900 s Breeze already had.
 * @param {string} verb @param {boolean} cold @param {boolean} [breeze]
 */
export function limitForModel(verb, cold, breeze = false) {
  return Math.max(breeze ? BREEZE_FLOOR : 0, limitFor(verb, cold));
}

/**
 * The name a loaded model is kept under in prefs: `tts:index_tts2`; `sfx:auto` when no model was named (the provider
 * chose one).
 * @param {string} verb @param {unknown} model
 */
export function loadedKey(verb, model) {
  const named = typeof model === 'string' ? model.trim() : '';
  return `${verb}:${named || 'auto'}`;
}

/**
 * Whether a key in prefs says the model has loaded here before (a time, in ms). Anything else is cold.
 * @param {unknown} loaded @param {string} key
 */
export function isLoaded(loaded, key) {
  if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) return false;
  const at = Number(/** @type {Record<string, unknown>} */ (loaded)[key]);
  return Number.isFinite(at) && at > 0;
}
