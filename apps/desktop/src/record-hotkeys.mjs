/**
 * record-hotkeys.mjs — 录屏的全局快捷键（F9 开、F9 停），以及"按上次的选择再录一次"要记住什么。
 *
 * 为什么是"上次的选择"：快捷键从桌面按下去时没有面板，没有屏幕列表，也没有人点"开始"。录屏软件的通行做法是
 * 复刻上一次的设置；第一次没有任何记录时，用一份保守的默认（所有屏幕、30 fps、3 秒倒计时、录系统声与光标、
 * 不录麦克风、不降噪、不水印——与面板里的默认一致）。
 *
 * 这里只有纯逻辑：键位、默认值、把存下来的 JSON 洗回一份能交给 Worker 的 job。真注册快捷键在 main.mjs。
 */

/** 录屏软件的通行键：开和停都是它，按一下切一次。 */
export const RECORD_HOTKEY = 'F9';

/** 帧率只认这四档（与 record-options.mjs 的 RECORD_FPS 同源）。 */
export const HOTKEY_FPS = [15, 24, 30, 60];

/** 没有任何"上次"时用的一份：所有屏幕、30 fps、3 秒倒计时、录系统声与光标、不录麦克风、不降噪、不水印。 */
export const DEFAULT_RECALL = Object.freeze({
  fps: 30,
  countdown: 3,
  captureSystemAudio: true,
  captureMicrophone: false,
  includeCursor: true,
  denoise: false,
  watermark: false,
});

/**
 * 一次录制要记下来的东西（写进 userData/record-last.json）：只记 Worker 与录后处理真吃的那些键，
 * 区域的数字必须还是整数，否则不记（记下一个坏矩形，下次快捷键就录到屏幕外面）。
 * @param {{region?: {x: number, y: number, w: number, h: number}} | null} options 交给 beginRecording 的 job 选项
 * @param {{denoise?: boolean, watermark?: boolean}} [post]
 */
export function savedRecall(options, post = {}) {
  const asked = options && typeof options === 'object' ? options : {};
  /** @type {{region?: {x: number, y: number, w: number, h: number}, fps?: number, countdown?: number, captureSystemAudio?: boolean, captureMicrophone?: boolean, includeCursor?: boolean, denoise: boolean, watermark: boolean}} */
  const saved = { denoise: post.denoise === true, watermark: post.watermark === true };
  const region = asked.region;
  if (region && [region.x, region.y, region.w, region.h].every(Number.isInteger)) {
    saved.region = { x: region.x, y: region.y, w: region.w, h: region.h };
  }
  if (HOTKEY_FPS.includes(asked.fps)) saved.fps = asked.fps;
  if (Number.isInteger(asked.countdown) && asked.countdown >= 0 && asked.countdown <= 10) saved.countdown = asked.countdown;
  for (const key of ['captureSystemAudio', 'captureMicrophone', 'includeCursor']) {
    if (typeof asked[key] === 'boolean') saved[key] = asked[key];
  }
  return saved;
}

/**
 * 洗回一份能直接交给 `beginRecording` 的 job 选项与 post：坏文件、旧版本、手改过的 JSON 都不许把快捷键变成
 * "录到屏幕外面"或"录出一段坏文件"，认不出的值一律退默认。区域不在这里校验（main.mjs 会按当时的屏幕再查一遍）。
 * @param {unknown} stored record-last.json 的内容，可能没有、可能是空对象
 * @returns {{options: {region?: {x: number, y: number, w: number, h: number}, fps: number, countdown: number, captureSystemAudio: boolean, captureMicrophone: boolean, includeCursor: boolean}, post: {denoise: boolean, watermark: boolean}}}
 */
export function recalledJob(stored) {
  const one = stored && typeof stored === 'object' ? /** @type {Record<string, unknown>} */ (stored) : {};
  /** @type {{region?: {x: number, y: number, w: number, h: number}, fps: number, countdown: number, captureSystemAudio: boolean, captureMicrophone: boolean, includeCursor: boolean}} */
  const options = {
    fps: HOTKEY_FPS.includes(/** @type {number} */ (one.fps)) ? /** @type {number} */ (one.fps) : DEFAULT_RECALL.fps,
    countdown: Number.isInteger(one.countdown) && /** @type {number} */ (one.countdown) >= 0 && /** @type {number} */ (one.countdown) <= 10
      ? /** @type {number} */ (one.countdown) : DEFAULT_RECALL.countdown,
    captureSystemAudio: typeof one.captureSystemAudio === 'boolean' ? one.captureSystemAudio : DEFAULT_RECALL.captureSystemAudio,
    captureMicrophone: typeof one.captureMicrophone === 'boolean' ? one.captureMicrophone : DEFAULT_RECALL.captureMicrophone,
    includeCursor: typeof one.includeCursor === 'boolean' ? one.includeCursor : DEFAULT_RECALL.includeCursor,
  };
  const region = /** @type {{x?: unknown, y?: unknown, w?: unknown, h?: unknown} | undefined} */ (one.region);
  if (region && [region.x, region.y, region.w, region.h].every(Number.isInteger)) {
    options.region = { x: /** @type {number} */ (region.x), y: /** @type {number} */ (region.y), w: /** @type {number} */ (region.w), h: /** @type {number} */ (region.h) };
  }
  return { options, post: { denoise: one.denoise === true, watermark: one.watermark === true } };
}

/**
 * 按下 F9 要做什么：正在录就停，没在录就开始；录不了（没有录制程序、系统拒绝）就什么都不做——按下去不能把
 * 上次录的东西弄丢，也不能假装开始。
 * @param {{running: boolean, available: boolean}} state
 * @returns {'start' | 'stop' | null}
 */
export function hotkeyIntent(state) {
  if (!state) return null;
  if (state.running) return 'stop';
  return state.available ? 'start' : null;
}

/** 面板与悬浮条要看的那个"录制状态"广播（主进程推，页面只读）。 */
export function recordStateNote(running, startedAt) {
  return { running: running === true, startedAt: running === true && Number.isFinite(startedAt) ? Number(startedAt) : null };
}

/**
 * 从桌面按 F9 录完、而当时没开工程（页面上没有能接住它的面板）时，系统通知里说的那句话。
 * 有工程开着时不发：那时页面自己的面板会给出「放到时间轴」，两条一起说就是重复。
 * @param {string} locale Electron 的 `app.getLocale()`，如 `zh-CN`、`en-US`
 * @param {string} file 文件名的显示（主进程传 basename）
 */
export function savedNote(locale, file) {
  const said = String(locale ?? '').toLowerCase();
  const name = String(file ?? '');
  if (said.startsWith('zh')) return { title: '录屏已保存', body: `${name} · 点一下打开所在文件夹` };
  if (said.startsWith('ja')) return { title: '画面を保存しました', body: `${name} · クリックでフォルダーを開く` };
  if (said.startsWith('ko')) return { title: '화면 녹화를 저장했습니다', body: `${name} · 클릭하면 폴더가 열립니다` };
  if (said.startsWith('es')) return { title: 'Grabación guardada', body: `${name} · haz clic para abrir la carpeta` };
  return { title: 'Recording saved', body: `${name} · click to open its folder` };
}
