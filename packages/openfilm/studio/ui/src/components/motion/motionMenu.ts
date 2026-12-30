/**
 * 真内嵌的 BAE 没有系统窗口，也就没有系统菜单栏。它把自己注册的整棵菜单树
 * （File/Edit/Composition/Layer/… 每一项的动作、可用态、勾选态）经 `/ui/menu` 交出来，
 * 这里存一份快照，交给软件自己的菜单栏去画、去点。
 *
 * 快照由动效页在帧流开着时轮询写入（见 MotionView），菜单栏读（见 ProjectView）。
 *
 * 分组规则（方案 B：页面感知 + 分区）：
 * - 同名组（文件/编辑/视图/设置/帮助/样式/工具）：软件项在上，分隔 + 「动效」小标题，BAE 项在下。
 * - 动效专属组（合成/图层/效果/动画/窗口）：独立成组，只在动效页出现，不并进软件菜单。
 */
import * as React from 'react';
import type { MenuBarEntry, MenuBarGroup } from '../AppMenuBar';

export type MotionMenuEntry =
  | { kind: 'sep' }
  | { kind: 'sub'; label: string; entries: MotionMenuEntry[] }
  | { kind: 'item'; id: string; label: string; enabled: boolean; checked?: boolean | null; action: string; params?: unknown };

export interface MotionMenu {
  /** 后端 tree.menus 的英文 key（旧版后端没给，回退到本地中文 label 映射） */
  id?: string;
  /** 本地化后的一级标题（展示用） */
  title: string;
  entries: MotionMenuEntry[];
}

let snapshot: MotionMenu[] = [];
/** 上一次的快照文本：每 1.5 秒轮询一次，内容没变就不通知，免得菜单被无谓重渲染关掉 */
let snapshotText = '[]';
const listeners = new Set<() => void>();

/** 同一份不重复通知（轮询每 1.5 秒来一次，多数时候内容没变） */
export function setMotionMenu(next: MotionMenu[]): void {
  if (next === snapshot) return;
  const text = JSON.stringify(next);
  if (text === snapshotText) return;
  snapshot = next;
  snapshotText = text;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const read = () => snapshot;

export function useMotionMenu(): MotionMenu[] {
  return React.useSyncExternalStore(subscribe, read, read);
}

/** 英文 menu id → 软件菜单栏组 id；同名组分区合并 */
const MERGE_GROUPS: Record<string, string> = {
  file: 'file',
  edit: 'edit',
  view: 'view',
  options: 'options',
  settings: 'options',
  help: 'help',
  style: 'style',
  tools: 'tools',
};

/** 动效专属：独立成组、仅动效页出现的 BAE 一级菜单（英文 id → 软件侧组 id） */
const MOTION_ONLY: Record<string, string> = {
  comp: 'motion-comp',
  layer: 'motion-layer',
  effect: 'motion-effect',
  animation: 'motion-animation',
  animate: 'motion-animation',
  window: 'motion-window',
};

/** 后端没给 id 时的中文标题兜底映射（BAE 中文表稳定） */
const ZH_LABEL: Record<string, string> = {
  文件: 'file',
  编辑: 'edit',
  视图: 'view',
  设置: 'options',
  帮助: 'help',
  样式: 'style',
  工具: 'tools',
  合成: 'motion-comp',
  图层: 'motion-layer',
  效果: 'motion-effect',
  动画: 'motion-animation',
  窗口: 'motion-window',
};

/** 一级菜单归属：先英文 id，再中文标题 */
function groupOf(menu: MotionMenu): { id: string; merge: boolean } {
  const key = (menu.id ?? '').toLowerCase();
  const merge = MERGE_GROUPS[key];
  if (merge) return { id: merge, merge: true };
  const only = MOTION_ONLY[key];
  if (only) return { id: only, merge: false };
  const label = ZH_LABEL[menu.title.trim()];
  if (label) return { id: label, merge: !label.startsWith('motion-') };
  /* 未识别的一级菜单：独立成组，随动效页出现 */
  return { id: `motion-${menu.title}`, merge: false };
}

/** 同名消歧：BAE 项与软件项撞名时的后缀改写（label 相等才替换） */
const RENAME: Record<string, string> = {
  新建项目: '新建动效工程',
  '新建项目...': '新建动效工程...',
  打开项目: '打开动效工程...',
  '打开项目...': '打开动效工程...',
  保存: '保存动效工程',
  '另存为...': '动效工程另存为...',
  '项目设置...': '动效工程设置...',
  '首选项...': '动效首选项...',
  关于: '关于 BAE',
};

/** 一个分组最多收多少条：效果这类菜单动辄几百条，全塞进 HTML 下拉会把页面拖慢 */
const CAP = 160;

function rename(label: string): string {
  return RENAME[label] ?? label;
}

function flatten(
  entries: readonly MotionMenuEntry[],
  run: (action: string, params?: unknown) => void,
  prefix = '',
  out: MenuBarEntry[] = [],
  budget = { left: CAP },
): MenuBarEntry[] {
  for (const entry of entries) {
    if (budget.left <= 0) break;
    if (entry.kind === 'sep') {
      const last = out.length ? out[out.length - 1]! : null;
      if (last && !('separator' in last) && !('heading' in last)) out.push({ separator: true as const, id: `bae-sep-${out.length}` });
      continue;
    }
    if (entry.kind === 'sub') {
      flatten(entry.entries, run, `${prefix}${entry.label} / `, out, budget);
      continue;
    }
    budget.left -= 1;
    out.push({
      id: `bae-${entry.id}`,
      label: `${prefix}${rename(entry.label)}`,
      disabled: !entry.enabled,
      ...(entry.checked == null ? {} : { checked: Boolean(entry.checked) }),
      run: () => run(entry.action, entry.params),
    });
  }
  return out;
}

/** 分区小标题（软件段与动效段之间的不可点行） */
function headingEntry(id: string, label: string): MenuBarEntry {
  return { heading: label, id };
}

/**
 * 把 BAE 的菜单并进软件自己的菜单栏：
 * - 同名一级菜单：软件项在上，分隔 + 「动效」小标题，BAE 项追加在下。
 * - 动效专属一级菜单：整组出现，`motionOnly` 为 false（不在动效页）时整条丢弃。
 */
export function mergeMotionMenus(
  groups: readonly MenuBarGroup[],
  menus: readonly MotionMenu[],
  run: (action: string, params?: unknown) => void,
  options: { motionOnly: boolean } = { motionOnly: true },
): MenuBarGroup[] {
  if (!menus.length || !options.motionOnly) return [...groups];
  const extra = new Map<string, { label: string; merge: boolean; items: MenuBarEntry[] }>();
  for (const menu of menus) {
    const { id, merge } = groupOf(menu);
    const items = flatten(menu.entries, run);
    if (!items.length) continue;
    const had = extra.get(id);
    extra.set(id, { label: had?.label ?? menu.title, merge, items: [...(had?.items ?? []), ...items] });
  }
  const merged = groups.map((group) => {
    const add = extra.get(group.id);
    if (!add) return group;
    extra.delete(group.id);
    return {
      ...group,
      items: [
        ...group.items,
        { separator: true as const, id: `bae-${group.id}-sep` },
        headingEntry(`bae-${group.id}-heading`, '动效'),
        ...add.items,
      ],
    };
  });
  if (options.motionOnly) {
    for (const [id, add] of extra) merged.push({ id, label: add.label, items: add.items });
  }
  return merged;
}
