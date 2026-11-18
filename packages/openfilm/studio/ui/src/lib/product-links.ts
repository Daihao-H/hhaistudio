import type { Language } from '@/i18n';
import { BRAND } from './brand-links.ts';

/** 一个渠道：名字与主页。 */
export interface CreatorChannel {
  id: string;
  href: string;
}

/** 创作者的渠道：来自品牌配置（product.json 的 links.creator），没有配置就是没有。 */
export const CREATOR_CHANNELS: readonly CreatorChannel[] = BRAND.creator.channels;

/**
 * 创作者的渠道：中文下五个全给（小红书 / B 站 / 抖音 / IG / YT），别的语言只留两个国际的。
 * 过滤不能去掉 —— 去掉了非中文用户会看到国内平台，中文用户会少三个渠道。
 * `channels` 可以另给一份（测试用），默认就是配置里的那一份。
 */
export function creatorChannels(language: Language, channels: readonly CreatorChannel[] = CREATOR_CHANNELS) {
  return language === 'zh-CN' ? [...channels] : channels.filter((channel) => channel.id === 'instagram' || channel.id === 'youtube');
}
