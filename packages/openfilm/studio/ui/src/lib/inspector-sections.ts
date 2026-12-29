/** The inspector's categories follow the controls that the selected object actually offers. */
export type InspectorTab = 'text' | 'wordart' | 'motion' | 'properties' | 'generate' | 'adjust' | 'effects' | 'sound' | 'advanced' | 'info';
export type InspectorKind = 'film' | 'video' | 'image' | 'audio' | 'page' | 'text' | 'caption' | 'layer' | 'multiple' | 'transition';

/* a line of words made with the library's text component has its own three first (TextInspector) */
export const INSPECTOR_TAB_ORDER: readonly InspectorTab[] = ['text', 'wordart', 'motion', 'properties', 'generate', 'adjust', 'effects', 'sound', 'advanced', 'info'];

const categories: Readonly<Record<string, InspectorTab>> = {
  text: 'text',
  wordart: 'wordart',
  motion: 'motion',
  tracking: 'motion',
  /* 生成：程序化影片（Bloodshot，GeneratorSection）。专业剪辑软件的生成类素材在素材/效果库的一个分类里新建、
     检查器只调参；这一页就是那条惯例的落点 —— 参数调好、渲完直接进时间轴，不必先去画布摆节点。 */
  generator: 'generate',
  adjust: 'adjust',
  filter: 'adjust',
  effects: 'effects',
  mask: 'effects',
  /* FX sections: without an explicit category a new section falls into 'properties'. */
  'fx-chain': 'effects',
  'fx-motion': 'motion',
  'fx-sound': 'sound',
  /*
   * 变速 (`#timing`, FilmInspector's TIMING_SECTION_ID) is deliberately absent: no entry here means it falls back to
   * 'properties', which is where the 属性 page draws SpeedField, the time remap and SpeedCurveField. To move it — or to
   * put a speed keyframe track beside it — add `'fx-speed': 'motion' | 'effects'` here **and** change
   * TIMING_SECTION_ID in FilmInspector.tsx. The tab is derived from the section id (`inspectorTabForSection`), so one
   * of the two alone changes nothing.
   */
  sound: 'sound',
  'music-edit': 'sound',
  advanced: 'advanced',
  source: 'advanced',
  'page-changes': 'advanced',
  'export-motion-blur': 'advanced',
  'advanced-properties': 'advanced',
  'element-attributes': 'advanced',
  'film-info': 'info',
};

export function inspectorTabForSection(id: string): InspectorTab {
  return categories[id] ?? 'properties';
}

/* any other clip's animation comes after its properties (ClipMotionSection), so a clip opens on its properties */
const CLIP_TAB_ORDER: readonly InspectorTab[] = ['properties', 'generate', 'motion', 'adjust', 'effects', 'sound', 'advanced', 'info'];

export function inspectorTabs(ids: readonly string[]): InspectorTab[] {
  const available = new Set(ids.map(inspectorTabForSection));
  return (available.has('text') ? INSPECTOR_TAB_ORDER : CLIP_TAB_ORDER).filter((tab) => available.has(tab));
}

/** A remembered category may not exist on the next selection, such as a silent still after a video. */
export function inspectorActiveTab(preferred: InspectorTab, available: readonly InspectorTab[]): InspectorTab {
  return available.includes(preferred) ? preferred : available[0] ?? 'properties';
}

/**
 * The category a selection opens on when nothing is remembered for its kind yet. A line of words opens on its own
 * controls; a sound opens on its levels, because the timeline's clip menu no longer offers volume / channel volume /
 * panner as a shortcut, so the mixer would otherwise be two clicks away from every sound; anything else opens on its
 * properties, as before.
 */
export function defaultInspectorTab(kind: InspectorKind): InspectorTab {
  return kind === 'text' ? 'text' : kind === 'audio' ? 'sound' : 'properties';
}

/** Hidden categories and folded groups must never receive the number fields' custom Tab navigation. */
export function inspectorFieldVisible(element: { closest: (selector: string) => unknown }): boolean {
  return !element.closest('[hidden], [data-inspector-folded="true"]');
}
