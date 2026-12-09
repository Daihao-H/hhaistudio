/**
 * 打包进界面的两份工作流（ComfyUI 的 UI 格式，提交时由主进程按 /object_info 转成 API 格式）。
 * 用 `?raw` 读入：运行时不走网络，也不要求用户机器上有这两份工作流。
 */
import imageWorkflow from '@/assets/workflows/3d/01-图片生成3D-10万面.json?raw';
import rigWorkflow from '@/assets/workflows/3d/02-自动绑骨-52骨骼.json?raw';

export const MODEL3D_WORKFLOWS = {
  image2mesh: { name: '01-图片生成3D-10万面.json', text: imageWorkflow },
  autorig: { name: '02-自动绑骨-52骨骼.json', text: rigWorkflow },
} as const;
