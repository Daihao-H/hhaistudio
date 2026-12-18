/**
 * record-camera.mjs — 摄像头画中画（录屏软件里"人像角标"那一项）。
 *
 * 为什么不交给 Worker：`SOURCE-OFFER.md` 里 Worker 只新增了 `--worker=record`，它的 job 不认摄像头；
 * 我们只在进程外调它、只读它录出的文件。所以摄像头由**我们自己的 ffmpeg** 另录一条，录完把这条叠到
 * 录屏右下角（与水印/降噪同一套收尾，成片仍写回同名 `screen.mp4`）。
 *
 * 本文件是纯函数（不 import electron，也不起进程）：
 *   - `parseCameraDevices`  读 `ffmpeg -list_devices true -f dshow -i dummy` 的 stderr，拿到摄像头名字；
 *   - `cameraCaptureArgs`   另录一条人像视频的 argv；
 *   - `cameraOverlayArgs`   把这条叠到录屏右下角的 argv（`eof_action=pass`：人像先结束时照常出画面）。
 *
 * 实测（本机）：`ffmpeg -list_devices true -f dshow -i dummy` 只有音频设备，枚举不到 video 设备 —— 即本机
 * 没有摄像头；`parseCameraDevices` 对这种输出返回空表，UI 便如实说"没有检测到摄像头"，不是假装能录。
 */

/** 人像默认占画面宽度的多少：18% 在 1080p 上约 345 px 宽，够看清人，又压不住界面。 */
export const CAMERA_WIDTH_RATIO = 0.18;
/** 离右下角的边（像素）：与 Watermark 的 24 px 同一条视觉线。 */
export const CAMERA_MARGIN = 24;
/** 人像最窄的宽：再小人脸就糊成一团，不如不叠。 */
export const CAMERA_MIN_WIDTH = 96;

/**
 * 从 `-list_devices` 的 stderr 里读摄像头名字。两种输出都要认：
 *   - 经典输出按段落分：`DirectShow video devices` 那一段里的引号名字就是摄像头；
 *   - 本机这个 ffmpeg 构建直接给每行标类型：`"Analogue 1 + 2 (Focusrite USB Audio)" (audio)`，
 *     没有摄像头时还会写 `Could not enumerate video devices (or none found).`。
 * `Alternative name` 行是同一个设备的 PnP 别名，不是第二个设备，不收。
 * @param {string} text ffmpeg 的 stderr
 * @returns {string[]}
 */
export function parseCameraDevices(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  /** @type {string[]} */
  const found = [];
  /** @type {'video' | 'audio' | null} */
  let section = null;
  for (const raw of lines) {
    /* ffmpeg 每行都带 `[dshow @ 0000] ` / `[in#0 @ 0000] ` 这样的前缀，去掉它再看内容 */
    const line = raw.replace(/^\[[^\]]*\]\s*/, '').trim();
    if (!line) continue;
    if (/DirectShow video devices/i.test(line)) { section = 'video'; continue; }
    if (/DirectShow audio devices/i.test(line)) { section = 'audio'; continue; }
    if (/Could not enumerate video devices/i.test(line)) { section = 'audio'; continue; }
    if (/^Alternative name/i.test(line)) continue;
    const quoted = line.match(/^"(.+?)"\s*(?:\((video|audio)\))?\s*$/);
    if (!quoted) continue;
    const kind = quoted[2] ?? section;
    if (kind !== 'video') continue;
    const name = quoted[1].trim();
    if (name && !found.includes(name)) found.push(name);
  }
  return found;
}

/**
 * 另录一条人像：dshow 采集，超快预设（录制阶段只求稳，不追求画质）。
 * 设备名整段用引号括起来：Windows 上的名字常带括号与冒号（`HD WebCam (1)`），不括会被当成参数分隔。
 * @param {{ device: string, out: string, fps?: number }} how
 * @returns {string[]}
 */
export function cameraCaptureArgs({ device, out, fps = 30 }) {
  const name = String(device ?? '').trim();
  if (!name) throw new Error('a camera is needed');
  return [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'dshow',
    '-rtbufsize', '256M',
    '-framerate', String(Number(fps) > 0 ? Number(fps) : 30),
    '-i', `video=${name.includes(' ') || /[():]/.test(name) ? `"${name.replace(/"/g, '')}"` : name}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p',
    out,
  ];
}

/**
 * 把人像叠到录屏右下角。没有画幅尺寸就不给参数（要先 `ffprobe` 一次，拿不到就别硬猜一个宽度）。
 * 画面重编码一次（叠图改的是像素）；声音照搬录屏那一路（`0:a?`：没有声音的录制也不会因此失败）。
 * @param {{ screen: string, camera: string, out: string, width: number, height: number, margin?: number, ratio?: number }} how
 * @returns {string[] | null}
 */
export function cameraOverlayArgs({ screen, camera, out, width, height, margin = CAMERA_MARGIN, ratio = CAMERA_WIDTH_RATIO }) {
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  if (!(w > 0 && h > 0)) return null;
  const want = Math.round(w * (Number(ratio) > 0 ? Number(ratio) : CAMERA_WIDTH_RATIO));
  const pipW = Math.max(CAMERA_MIN_WIDTH, Math.round(want / 2) * 2);
  const edge = Math.max(0, Math.round(Number(margin)));
  const filter = `[1:v]scale=w=${pipW}:h=-2[pip];[0:v][pip]overlay=x=W-w-${edge}:y=H-h-${edge}:eof_action=pass:shortest=0[outv]`;
  return [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', screen,
    '-i', camera,
    '-filter_complex', filter,
    '-map', '[outv]',
    '-map', '0:a?',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'copy',
    '-movflags', '+faststart',
    out,
  ];
}

/**
 * 叠不叠：人像那条文件可能没录成（设备被别的程序占用、录到一半拔了），空文件或不存在的都跳过，
 * 成片照常交出——人像不在，比整段录屏丢了强。
 * @param {{ cameraPath?: string | null, exists?: (path: string) => boolean, size?: (path: string) => number }} how
 */
export function shouldOverlay({ cameraPath, exists = () => false, size = () => 0 }) {
  if (!cameraPath) return false;
  try {
    return exists(cameraPath) && size(cameraPath) > 0;
  } catch {
    return false;
  }
}

/**
 * `ffprobe -show_streams -print_format json` 里的画面宽高：叠人像要按它算人像多大、离角多远。
 * 读不懂就给 null（调用方不叠，而不是猜一个宽度把人像糊满屏）。
 * @param {unknown} probe
 * @returns {{ width: number, height: number } | null}
 */
export function videoSize(probe) {
  const streams = /** @type {{streams?: unknown}} */ (probe)?.streams;
  if (!Array.isArray(streams)) return null;
  const video = streams.find((one) => one && typeof one === 'object' && /** @type {{codec_type?: unknown}} */ (one).codec_type === 'video');
  const width = Number(/** @type {{width?: unknown}} */ (video)?.width);
  const height = Number(/** @type {{height?: unknown}} */ (video)?.height);
  if (!(width > 0 && height > 0)) return null;
  return { width, height };
}

/** 同上，读文本。 */
export function videoSizeText(text) {
  try {
    return videoSize(JSON.parse(String(text ?? '')));
  } catch {
    return null;
  }
}
