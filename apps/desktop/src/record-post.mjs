/**
 * 录完的两件收尾（T7 里剩下的两项，Worker 自己不做的）：麦克风降噪、水印烧录。
 *
 * 为什么放在录完之后、而不是录制中：
 *   - Worker 的 job 只认区域、帧率、倒计时、光标与两路声音（`record-options.mjs` 记的实测），摄像头/水印/降噪
 *     这类"画面里加东西"的开关它一概不认；
 *   - 我们自己的 ffmpeg 就在包里（`runtime/ffmpeg`），录完对它跑一遍，成片还是那个 `screen.mp4`，
 *     Studio 那边照常当素材导进来，不需要第二套导入路径。
 *
 * 本文件是纯函数：给参数、返回 ffmpeg 的 argv。真起进程在 `main.mjs`（`postRecord`）。
 */

/** 降噪链：先切掉 90 Hz 以下的空调/桌面震动，再做 FFT 降噪，最后限幅防止齿音顶到 0 dB。 */
export const DENOISE_CHAIN = 'highpass=f=90,afftdn=nf=-30,alimiter=limit=0.97';

/** drawtext 的文本里，这几个字符会被 filtergraph 当成语法，必须转义（单引号括起来之后仍要转 `\` 与 `'`）。 */
export function escapeDrawText(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/:/g, '\\:')
    .replace(/%/g, '\\%');
}

/** filtergraph 里的 Windows 路径：反斜杠换正斜杠，盘符的冒号要转义，再整段用单引号括起来。 */
export function filterPath(path) {
  return `'${String(path ?? '').replace(/\\/g, '/').replace(/:/g, '\\:')}'`;
}

/**
 * 右下角的水印。字号随画面高度走（1080p 约 34 px，4K 约 68 px），留 24 px 边，白字 60% 不透明度——
 * 够看见，又不至于把界面右下角那排按钮盖住。
 * @param {{ text: string, fontFile: string, height: number }} how
 */
export function watermarkFilter({ text, fontFile, height }) {
  const fontSize = Math.max(14, Math.round(Number(height) / 32) || 14);
  return `drawtext=fontfile=${filterPath(fontFile)}:text='${escapeDrawText(text)}':fontcolor=white@0.6:fontsize=${fontSize}:x=w-text_w-24:y=h-text_h-24`;
}

/**
 * 录完之后要跑的那一次 ffmpeg：`null` 表示不用跑（两个开关都关着）。
 *
 * 只有降噪时视频流直接 `-c:v copy`（不重编码，几秒就完）；要烧水印就必须重编码一次（drawtext 改的是像素）。
 * 没有声音的录制**不带** `-af`：ffmpeg 在"过滤器指向不存在的流"时会整条失败，那会把一段好好的录屏弄丢。
 * @param {{ input: string, output: string, denoise?: boolean, watermark?: { text: string, fontFile: string, height: number } | null, audio?: boolean }} how
 * @returns {string[] | null}
 */
export function postArgs({ input, output, denoise = false, watermark = null, audio = false }) {
  if (!denoise && !watermark) return null;
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', input];
  if (watermark) {
    args.push('-vf', watermarkFilter(watermark), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p');
  } else {
    args.push('-c:v', 'copy');
  }
  if (audio) {
    if (denoise) args.push('-af', DENOISE_CHAIN, '-c:a', 'aac', '-b:a', '192k');
    else args.push('-c:a', 'copy');
  } else {
    args.push('-an');
  }
  args.push('-movflags', '+faststart', output);
  return args;
}

/**
 * `ffprobe -show_streams -print_format json` 的答案里有没有声音流。
 * 读不懂就当没有：宁可不降噪，也不要因为一条 -af 把整段录制跑失败。
 * @param {unknown} probe
 */
export function probeHasAudio(probe) {
  const streams = /** @type {{streams?: unknown}} */ (probe)?.streams;
  return Array.isArray(streams) && streams.some((one) => one && typeof one === 'object' && /** @type {{codec_type?: unknown}} */ (one).codec_type === 'audio');
}

/** 从 `ffprobe` 的 stdout 文本读出"有没有声音"，读不懂一律 false。 */
export function probeHasAudioText(text) {
  try {
    return probeHasAudio(JSON.parse(String(text ?? '')));
  } catch {
    return false;
  }
}

/** 画面高度（水印字号按它算）；读不到给 null，由调用方退一个默认值。 */
export function videoHeight(probe) {
  const streams = /** @type {{streams?: unknown}} */ (probe)?.streams;
  if (!Array.isArray(streams)) return null;
  const video = streams.find((one) => one && typeof one === 'object' && /** @type {{codec_type?: unknown}} */ (one).codec_type === 'video');
  const height = Number(/** @type {{height?: unknown}} */ (video)?.height);
  return Number.isFinite(height) && height > 0 ? height : null;
}

/** 同上，读文本。 */
export function videoHeightText(text) {
  try {
    return videoHeight(JSON.parse(String(text ?? '')));
  } catch {
    return null;
  }
}
