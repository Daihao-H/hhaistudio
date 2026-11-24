/**
 * E-09's channel treatment — each side's linear gain, and the panner — as the player hears it and as ffmpeg stages that
 * reproduce it. Both mix paths take their stages from here (`shared.mjs`'s `mixGraph`, the plain mix; `audio-mix.mjs`'s
 * `buildMixGraph`, the mix through the project's chain), so an export sounds as the preview does.
 *
 * The numbers are the player's (`studio/ui/src/editor/player.ts`, `sideGainsOf` / `panOf`): a balance fades the far side
 * only and leaves the near one alone, as a desk's balance does; a pan is equal power, cos/sin of (pan + 1) · π/4. The
 * player inserts nothing for a neutral treatment, and neither does this: both sides 1, no balance, no mode adds no stage,
 * so an export without a treatment keeps its bytes.
 *
 * @typedef {{ channelVolume?: { left?: number, right?: number }, panner?: { balance?: number, mode?: 'balance' | 'pan' } }} ChannelTreatment
 */

/** A number as the shortest text that means it, in a filter graph. */
const fmt = (v) => String(Number(v.toFixed(6)));

/** One side's gain: 1 unless the clip sets a finite, non-negative one; 5× at most, as the volume field is. */
function sideOf(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, 5) : 1;
}

/** −1…1, or 0 when it is not a number. */
function clamped(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
}

/** The balance a treatment sets (−1…1): a `pan` panner is applied apart (panPositionOf), so this is 0 there. */
function balanceOf(treatment) {
  if (treatment?.panner?.mode === 'pan') return 0;
  return clamped(treatment?.panner?.balance);
}

/**
 * The pan position a treatment sets, −1…1: 0 unless its panner is a `pan` (a balance is folded into channelGainsOf).
 * @param {ChannelTreatment | null | undefined} treatment
 * @returns {number}
 */
export function panPositionOf(treatment) {
  if (treatment?.panner?.mode !== 'pan') return 0;
  return clamped(treatment.panner.balance);
}

/**
 * A treatment's two sides as linear gains, the balance folded in — the player's numbers. `[1, 1]` is "as it was".
 * @param {ChannelTreatment | null | undefined} treatment
 * @returns {[number, number]}
 */
export function channelGainsOf(treatment) {
  const balance = balanceOf(treatment);
  return [
    sideOf(treatment?.channelVolume?.left) * (balance > 0 ? 1 - balance : 1),
    sideOf(treatment?.channelVolume?.right) * (balance < 0 ? 1 + balance : 1),
  ];
}

/**
 * The ffmpeg stages a treatment adds to a stereo signal (a mono file is copied to both sides first): one `pan` scaling
 * each side — a balance fading the far side only, or an equal-power pan — and none at all when nothing is set.
 * @param {ChannelTreatment | null | undefined} treatment
 * @returns {string[]}
 */
export function channelStagesOf(treatment) {
  const [left, right] = channelGainsOf(treatment);
  const pan = panPositionOf(treatment);
  /* a pan at the centre is no pan: the player inserts no panner there either, so the sides stay as they are */
  if (pan !== 0) {
    const angle = ((pan + 1) * Math.PI) / 4;
    return [`pan=stereo|c0=${fmt(Math.cos(angle) * left)}*c0|c1=${fmt(Math.sin(angle) * right)}*c1`];
  }
  if (left === 1 && right === 1) return [];
  return [`pan=stereo|c0=${fmt(left)}*c0|c1=${fmt(right)}*c1`];
}
