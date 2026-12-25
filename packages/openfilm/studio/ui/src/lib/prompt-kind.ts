/**
 * 提示词优化助手面向的生成类型：音乐 / 音效 / 图片 / 视频。
 * 纯函数放在这里，界面与测试共用一套关键词判断，不碰 React 或主进程。
 */
export const PROMPT_KIND_CHIPS = ['auto', 'music', 'sfx', 'image', 'video'] as const;
export type PromptKind = (typeof PROMPT_KIND_CHIPS)[number];
export type PromptTargetKind = 'image' | 'video' | 'music' | 'sfx';

/**
 * 画布 make 节点 → 优化专业方向；tts（台词本身，不是生成风格描述）与 seed-audio（自有工作台）不挂优化按钮。
 */
export function promptMediaForMake(make: string): PromptTargetKind | null {
  if (make === 'image' || make === 'video' || make === 'music' || make === 'sfx') return make;
  return null;
}

/** 用户没点类型时，从原话里猜这次是在做音乐、音效、图片还是视频；猜不出就留给模型按通用规则处理。 */
export function guessKind(text: string): PromptKind {
  if (/音效|拟音|撞击|脚步|关门|风声|雨声|爆炸|环境声|sfx|sound\s*effect|foley/i.test(text)) return 'sfx';
  if (/音乐|歌曲|配乐|旋律|歌词|作曲|曲风|编曲|乐器|和弦|人声|bpm|bgm|song|music|melody|instrumental|vocal|lyrics/i.test(text)) return 'music';
  if (/运镜|镜头|推近|拉远|摇镜|环绕|航拍|视频|短片|动画|转场|video|cinematic|camera|shot/i.test(text)) return 'video';
  if (/图片|照片|插画|海报|场景|画面|人像|橱窗|灯光|色调|光影|构图|背景|特写|image|photo|illustration|portrait/i.test(text)) return 'image';
  return 'auto';
}
