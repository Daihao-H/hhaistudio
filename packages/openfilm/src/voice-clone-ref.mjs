// @ts-check
/**
 * What a voice's sample **says**, for the engines that need the words to clone it.
 *
 * Breeze TTS 2 clones from a sample **and** the sentence in it (`ref_audio` + `ref_text`): without the words it
 * cannot prepare the reference, and the sound it makes is not the voice. MOSS-TTS-Nano does not need them.
 *
 * Two ways to get them, in this order:
 *
 *   1. **The voice's own record**: a voice made in this computer's voice library keeps what its sample said
 *      (`meta.json`'s `refText`, written when it was made). Nothing is guessed and nothing is run.
 *   2. **Ask the engine**: the sample is transcribed by the engine that is already running (VoiceLab's own
 *      faster-whisper). The answer is remembered for as long as this process lives, so a batch of clips in the
 *      same voice transcribes once.
 *
 * A sample that is neither in the library nor transcribable has **no** words: the answer is the empty string, and
 * what to do about that is the caller's business (it says so in a sentence the person can act on).
 *
 * This module knows nothing about any engine: the transcriber is given to it, so it can be tested without one.
 */
import { basename, dirname, resolve, sep } from 'node:path';

/** How much of a sample's words are kept. A sample is at most a minute; 600 characters is more than enough. */
const MAX_REF_TEXT = 600;

/**
 * The voice id a sample belongs to, when the sample is a voice of this computer's own library
 * (`<voices>/<id>/reference.wav`); null when it is any other file.
 * @param {string} sample
 * @param {string | (() => string)} root the voices folder
 * @returns {string | null}
 */
export function voiceIdOfSample(sample, root) {
  const at = resolve(String(sample ?? ''));
  const base = resolve(typeof root === 'function' ? root() : String(root ?? ''));
  if (at === base || !at.startsWith(base + sep)) return null;
  /* <root>/<id>/reference.wav — one folder below the voices folder, and the file is the sample itself */
  const folder = dirname(at);
  if (dirname(folder) !== base) return null;
  if (basename(at) !== 'reference.wav') return null;
  return basename(folder);
}

/**
 * A function that says what a sample says, and remembers the ones it had to transcribe.
 *
 * @param {{
 *   root: string | (() => string),
 *   readVoice: (id: string) => { refText?: string } | null,
 *   transcribe?: (sample: string) => Promise<string>,
 * }} options
 * @returns {(sample: string) => Promise<string>}
 */
export function makeRefTextFinder({ root, readVoice, transcribe }) {
  /** What was transcribed, by the sample it came from: the same voice asked twice is transcribed once. */
  /** @type {Map<string, string>} */
  const cache = new Map();
  return async (sample) => {
    const at = resolve(String(sample ?? ''));
    const said = cache.get(at);
    if (said !== undefined) return said;
    /* 1. the voice's own record */
    const id = voiceIdOfSample(at, root);
    if (id) {
      const voice = readVoice(id);
      const own = typeof voice?.refText === 'string' ? voice.refText.trim() : '';
      if (own) {
        cache.set(at, own);
        return own;
      }
    }
    /* 2. the engine's own ears */
    if (!transcribe) return '';
    let heard = '';
    try {
      heard = String(await transcribe(at) ?? '').trim();
    } catch {
      /* the engine could not hear it: no words, and the caller says so in its own words */
      heard = '';
    }
    const kept = heard.slice(0, MAX_REF_TEXT);
    cache.set(at, kept);
    return kept;
  };
}
