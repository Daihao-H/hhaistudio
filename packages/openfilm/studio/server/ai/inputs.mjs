// @ts-check
/**
 * What a run's inputs come to, as one string: the same value every time, whatever order the keys came in.
 *
 * Only the server computes it — once when a run is prepared, once more when it is confirmed — so a page cannot
 * confirm something other than what it prepared (方案二 D-R3).
 */
import { createHash } from 'node:crypto';

/**
 * A value as text with every object's keys in order, at every level: `{ b: 1, a: 2 }` and `{ a: 2, b: 1 }` are one
 * thing. Arrays keep their order; what JSON cannot carry (undefined, NaN, Infinity) is null, as JSON.stringify does.
 * @param {unknown} value @returns {string}
 */
export function canonical(value) {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map((one) => canonical(one)).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((key) => /** @type {Record<string, unknown>} */ (value)[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(/** @type {Record<string, unknown>} */ (value)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** @param {unknown} value @returns {string} */
const sha256 = (value) => createHash('sha256').update(canonical(value)).digest('hex');

/** What the inputs of a run come to. @param {Record<string, unknown>} inputs */
export const hashInputs = (inputs) => sha256(inputs);

/** What the reference files of a run come to (their order matters: the first is not the second). @param {string[]} refs */
export const hashRefs = (refs) => sha256(refs);
