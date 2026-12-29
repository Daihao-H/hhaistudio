/** 程序化影片（Bloodshot）的展示名与参数说明：画布节点面板和检查器的「生成」分类共用一份。 */
import type { useT } from '@/i18n';

type T = ReturnType<typeof useT>;

/** 上游随包只有两片，上游没给展示名：下拉里用别名，认不出的片仍显示 slug */
export const FILM_NAME_KEYS: Record<string, string> = { celadon: 'canvas.tool.bloodFilmCeladon', copper_relay: 'canvas.tool.bloodFilmRelay' };

export const filmName = (t: T, id: string) => (FILM_NAME_KEYS[id] ? t(FILM_NAME_KEYS[id]) : id);

/** 参数说明同理：这两片认识的参数说中文，认不出的参数仍说上游原文 */
export const FILM_PARAM_KEYS: Record<string, string> = {
  lift: 'canvas.tool.bloodParam.lift', key_x: 'canvas.tool.bloodParam.keyX', key_width: 'canvas.tool.bloodParam.keyWidth',
  glaze: 'canvas.tool.bloodParam.glaze', bpm: 'canvas.tool.bloodParam.bpm', lamp: 'canvas.tool.bloodParam.lamp',
  travel: 'canvas.tool.bloodParam.travel',
};

export const filmParamHint = (t: T, name: string, upstream: string | undefined) =>
  (FILM_PARAM_KEYS[name] ? t(FILM_PARAM_KEYS[name]) : upstream);
