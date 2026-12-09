/**
 * 「3D 建模」的纯辅助：阶段文案键、错误码文案键、图片尺寸与时长。
 * 工作流 JSON 见 lib/model3d-workflows.ts（`?raw` 读入，运行时不走网络）。
 */

export const IMAGE_STAGES = ['prepare', 'bg_removal', 'geometry', 'shape', 'remesh', 'uv', 'texture', 'export'] as const;
export const RIG_STAGES = ['weights', 'rig', 'skin', 'export'] as const;

export const stagesOf = (kind: 'image2mesh' | 'autorig') => (kind === 'autorig' ? RIG_STAGES : IMAGE_STAGES);

/** 阶段名 → i18n 键（服务端只给英文阶段名，文案全在五套语言表里）。 */
export function stageKey(kind: 'image2mesh' | 'autorig', stage: string): string {
  if (stage === 'done') return 'model3d.stage.done';
  return stagesOf(kind).includes(stage as never) ? `model3d.stage.${stage}` : 'model3d.stage.prepare';
}

/** 界面要解释的错误码（服务端在任务上给 code；界面只认这些）。 */
export const ERROR_CODES = ['E_TIMEOUT', 'E_OOM', 'E_BAD_IMAGE', 'E_ENGINE', 'E_WORKFLOW', 'E_NO_OUTPUT', 'E_BUSY', 'E_BAD_REQUEST', 'E_NO_PROJECT'] as const;

/** 错误码 → i18n 键；没有码时给一句通用的话。 */
export function errorKey(code?: string | null): string {
  return code && (ERROR_CODES as readonly string[]).includes(code) ? `model3d.err.${code}` : 'model3d.err.unknown';
}

/** 0:07 / 1:23 / 12:03 */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** 图片的长边与尺寸，给上传前的本地校验用（服务端还会再验一次文件头）。 */
export function imageSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((done, fail) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { const size = { width: image.naturalWidth, height: image.naturalHeight }; URL.revokeObjectURL(url); done(size); };
    image.onerror = () => { URL.revokeObjectURL(url); fail(new Error('unreadable image')); };
    image.src = url;
  });
}

/** 上传前的客户端校验：类型、10MB、长边 512（尺寸读不出来按不合法处理）。 */
export async function checkImageFile(file: File): Promise<'ok' | 'type' | 'size' | 'small'> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return 'type';
  if (file.size > 10 * 1024 * 1024) return 'size';
  try {
    const { width, height } = await imageSize(file);
    return Math.max(width, height) >= 512 ? 'ok' : 'small';
  } catch {
    return 'type';
  }
}
