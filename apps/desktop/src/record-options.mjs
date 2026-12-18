/**
 * What the top bar's recorder may ask the worker for, checked once at the app's edge (main.mjs).
 *
 * The worker's job file is its own program's input (record-worker.mjs writes it): the page can name a region and
 * whether the system's own sound is recorded, and nothing else. A region the worker could not record sensibly is
 * refused here rather than handed on — the worker would otherwise capture whatever it made of it (a zero-sized,
 * an off-screen or an absurdly large area) and the person would get a file of the wrong thing.
 */

/** The smallest side a recorded area may have, in physical pixels. */
export const REGION_MIN = 16;
/** The largest side: 8K, beyond any screen this app is run on. */
export const REGION_MAX = 8192;
/** 帧率的选择：Worker 认这四档（录出来的文件头就是它），别的值一律不收。 */
export const RECORD_FPS = [15, 24, 30, 60];
/** 倒计时最长 10 秒：再长就不是倒计时，是忘了开始。 */
export const COUNTDOWN_MAX = 10;

const isInteger = (value) => Number.isInteger(value);

/**
 * One area, if the worker can record it: whole physical pixels, a side between REGION_MIN and REGION_MAX, and
 * inside the virtual screen when its bounds are known (left/top may be negative on a screen placed left of the first).
 * @param {unknown} value
 * @param {{x: number, y: number, w: number, h: number} | null} [bounds] the virtual screen, in physical pixels
 * @returns {{x: number, y: number, w: number, h: number} | null}
 */
export function cleanRegion(value, bounds = null) {
  if (!value || typeof value !== 'object') return null;
  const { x, y, w, h } = /** @type {{x?: unknown, y?: unknown, w?: unknown, h?: unknown}} */ (value);
  if (![x, y, w, h].every(isInteger)) return null;
  if (w < REGION_MIN || h < REGION_MIN || w > REGION_MAX || h > REGION_MAX) return null;
  if (bounds) {
    if (x < bounds.x || y < bounds.y || x + w > bounds.x + bounds.w || y + h > bounds.y + bounds.h) return null;
  }
  return { x, y, w, h };
}

/**
 * The job options the page asked for, with only what the worker takes: `region`, `captureSystemAudio`,
 * `captureMicrophone`, `fps`, `countdown` and `includeCursor`. Anything else the page sends is dropped, and a region
 * that cannot be recorded refuses the whole job (`reason: 'region'`) instead of being silently widened to the whole
 * screen.
 *
 * 帧率、倒计时、光标这几项是实测能被 Worker 认下的（帧率 15/24/30/60：录出来的文件头就是那个帧率）；码率与分辨率
 * 不被认——Worker 在录制阶段按原始画质写文件，`exportOpts` 里的 baseBitrateMbps/resolution 不改变它。所以这里
 * 根本不收码率：收了就是骗人，导出时再由 HHAIStudio 自己的 ffmpeg 决定。
 *
 * The system's own sound is asked for only when this build can record it (`systemAudio`, the capture plugin's own
 * capability). When the page asks for it and this build cannot, the option is turned off rather than handed on: a
 * worker without the capability would otherwise write a track that looks like sound and plays silence. The answer
 * says so (`degraded: 'systemAudio'`) so the page can say why.
 * @param {unknown} input
 * @param {{ bounds?: {x: number, y: number, w: number, h: number} | null, systemAudio?: boolean }} [where]
 * @returns {{ok: true, options: {region?: {x: number, y: number, w: number, h: number}, captureSystemAudio?: boolean, captureMicrophone?: boolean}, post: {denoise: boolean, watermark: boolean}, degraded?: 'systemAudio'} | {ok: false, reason: 'region'}}
 */
export function recordOptions(input, { bounds = null, systemAudio = true } = {}) {
  const asked = input && typeof input === 'object' ? /** @type {Record<string, unknown>} */ (input) : {};
  /** @type {{region?: {x: number, y: number, w: number, h: number}, captureSystemAudio?: boolean, captureMicrophone?: boolean}} */
  const options = {};
  /** 录完由我们自己的 ffmpeg 做的两件事（Worker 不认这两个开关，所以不写进 job）：降噪、水印 */
  const post = { denoise: asked.denoise === true, watermark: asked.watermark === true };
  let degraded = false;
  if (asked.region !== undefined && asked.region !== null) {
    const region = cleanRegion(asked.region, bounds);
    if (!region) return { ok: false, reason: 'region' };
    options.region = region;
  }
  if (typeof asked.captureSystemAudio === 'boolean') {
    /* a build without the capability never records the system's sound, whatever was asked */
    const wanted = asked.captureSystemAudio && systemAudio;
    if (asked.captureSystemAudio && !systemAudio) degraded = true;
    options.captureSystemAudio = wanted;
  }
  if (typeof asked.captureMicrophone === 'boolean') options.captureMicrophone = asked.captureMicrophone;
  /* 实测能被认下的那几项（见上面的说明）：帧率只收四种，倒计时 0…10 秒，光标是开关 */
  if (isInteger(asked.fps) && RECORD_FPS.includes(asked.fps)) options.fps = asked.fps;
  if (isInteger(asked.countdown) && asked.countdown >= 0 && asked.countdown <= COUNTDOWN_MAX) options.countdown = asked.countdown;
  if (typeof asked.includeCursor === 'boolean') options.includeCursor = asked.includeCursor;
  return degraded ? { ok: true, options, post, degraded: 'systemAudio' } : { ok: true, options, post };
}

/**
 * Whether the bundled capture plugin says it can record the system's sound (`Plugin_Capture.plugin.json`'s
 * `recording-audio` capability). A build without it keeps the switch in the panel, disabled and with the reason.
 * @param {unknown} manifest
 * @returns {boolean}
 */
export function hasSystemAudio(manifest) {
  const capabilities = /** @type {{capabilities?: unknown}} */ (manifest)?.capabilities;
  return Array.isArray(capabilities) && capabilities.includes('recording-audio');
}

/**
 * The whole desktop the screens make up, in physical pixels: the worker records in those, while Electron's displays
 * are laid out in DIPs. `toPhysical` is Electron's `screen.dipToScreenPoint` on Windows; without it the DIP rectangle
 * is returned as it is (one screen at 100 % is the same in both).
 * @param {Array<{bounds?: {x: number, y: number, width: number, height: number}}>} displays
 * @param {((point: {x: number, y: number}) => {x: number, y: number}) | null} [toPhysical]
 * @returns {{x: number, y: number, w: number, h: number} | null}
 */
export function virtualScreenRect(displays, toPhysical = null) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const display of displays ?? []) {
    const at = display?.bounds;
    if (!at) continue;
    left = Math.min(left, at.x);
    top = Math.min(top, at.y);
    right = Math.max(right, at.x + at.width);
    bottom = Math.max(bottom, at.y + at.height);
  }
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  const first = toPhysical ? toPhysical({ x: left, y: top }) : { x: left, y: top };
  const last = toPhysical ? toPhysical({ x: right, y: bottom }) : { x: right, y: bottom };
  const w = Math.round(last.x - first.x);
  const h = Math.round(last.y - first.y);
  if (w <= 0 || h <= 0) return null;
  return { x: Math.round(first.x), y: Math.round(first.y), w, h };
}
