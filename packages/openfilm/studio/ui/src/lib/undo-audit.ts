/**
 * M5-2 — the undo/redo audit list: every operation on a film that can be undone today, one row each, with what makes
 * its edit (so its undo step), what protects it when the change is dangerous, and the test that proves it. The list is
 * data, `undo-audit.test.ts` runs one case per row (the row's id names the case and the test), so a row cannot be left
 * unchecked: a missing case fails, and a case without a row fails too.
 *
 * The audit covers what the studio writes to film.html now. Write-back (`film.writeback`, the agent's own edits) is
 * not an undoable operation of this studio and is out of scope.
 *
 * Every edit is one step: `use-film`'s `edit(ops)` records `inverse(before, after, ops)` (editor/undo.ts) and undo
 * applies it through the server's `applyOps`. A roundtrip case therefore asserts exactly what undo/redo do:
 *   after  = applyOps(before, ops)
 *   back   = applyOps(after,  inverse(before, after, ops))
 *   redo   = applyOps(back,   ops)
 * with `back` equivalent to `before` and `redo` equivalent to `after`.
 *
 * "Equivalent" is the document's own equivalence: film.html never holds an empty `keyframes` map or an empty
 * `fxPresets.items` list (film-doc's `readFilm` drops both), so a step that empties one leaves the canonical absence —
 * the same file, the same project. Cases with no field to canonicalise are compared strictly.
 */

export type UndoCategory =
  | 'keyframes' | 'effects' | 'layers' | 'transitions' | 'placement' | 'align' | 'templates' | 'timeline' | 'protection';

export interface UndoAuditEntry {
  /** The case in undo-audit.test.ts, and this row. */
  id: string;
  category: UndoCategory;
  /** The gesture, in the person's words. */
  operation: string;
  /** What turns it into film.html ops (one edit, one step). */
  producer: string;
  /** How the step is taken back. */
  undo: string;
  /** Dangerous-operation protection (locked track, agent writing, history bounds); `dash` when the step is reversible. */
  protection: string;
  /** The test that runs it: `undo-audit.test.ts` case `<id>`. */
  evidence: string;
  kind: 'roundtrip' | 'guard';
}

export const UNDO_CATEGORIES: readonly UndoCategory[] = [
  'keyframes', 'effects', 'layers', 'transitions', 'placement', 'align', 'templates', 'timeline', 'protection',
];

const CASE = 'undo-audit.test.ts';

export const UNDO_AUDIT: readonly UndoAuditEntry[] = [
  /* ── 关键帧 ─────────────────────────────────────────────────────────────── */
  {
    id: 'KF-1', category: 'keyframes', kind: 'roundtrip',
    operation: '关键帧轨道改变换（不透明度/位移…）',
    producer: 'components/KeyframeTrack 提交 → lib/keyframe-model withChannel → ProjectView commitKeyframeChannel（keyframes + props 一次编辑）',
    undo: 'keyframes 根集合与 clip.style 的字段差异各一条反向操作',
    protection: '锁定片段不进入 KeyframeTrack（keyframeLocked）；无其他危险面',
    evidence: CASE,
  },
  {
    id: 'KF-2', category: 'keyframes', kind: 'roundtrip',
    operation: '关键帧轨道改音量',
    producer: 'lib/keyframe-model withChannel（volume 时钟为 source-local）→ 同一编辑写 keyframes + props.volumeCurve',
    undo: '同上：keyframes 根集合与 volumeCurve 字段差异',
    protection: '锁定片段不进入 KeyframeTrack',
    evidence: CASE,
  },
  {
    id: 'KF-3', category: 'keyframes', kind: 'roundtrip',
    operation: '效果参数加关键帧',
    producer: 'components/effects/EffectCard → lib/effects setKeyframeInChain → use-film commitChain(fields.fx)',
    undo: 'fx 字段整体前后差异（props.fields）',
    protection: '智能体写入期间的冲突步由 editor/steps 丢弃并说明',
    evidence: CASE,
  },
  {
    id: 'KF-4', category: 'keyframes', kind: 'roundtrip',
    operation: '删效果参数关键帧',
    producer: 'EffectCard 删除关键帧 → removeKeyframeInChain → commitChain',
    undo: 'fx 字段整体前后差异',
    protection: '同上',
    evidence: CASE,
  },
  {
    id: 'KF-5', category: 'keyframes', kind: 'roundtrip',
    operation: '效果参数动画开关（保留/停用关键帧）',
    producer: 'EffectCard 动画开关 → setParamAnimationInChain → commitChain',
    undo: 'fx 字段整体前后差异',
    protection: '同上',
    evidence: CASE,
  },
  {
    id: 'KF-6', category: 'keyframes', kind: 'roundtrip',
    operation: '清空效果参数关键帧',
    producer: 'EffectCard 清除 → clearKeyframesInChain → commitChain',
    undo: 'fx 字段整体前后差异',
    protection: '同上',
    evidence: CASE,
  },
  {
    id: 'KF-7', category: 'keyframes', kind: 'roundtrip',
    operation: '改关键帧缓动曲线',
    producer: 'EffectCard 曲线 → setEasingInChain → commitChain',
    undo: 'fx 字段整体前后差异',
    protection: '同上',
    evidence: CASE,
  },
  {
    id: 'KF-8', category: 'keyframes', kind: 'guard',
    operation: '通道清空与快照恢复（动画层）',
    producer: 'lib/animation/property-channel EditableChannel.clear（返回快照）/ restore',
    undo: 'clear 交回的快照即撤销依据；restore 放回开关与全部点',
    protection: '清空是独立操作，不是开关的副作用（开关保留点）',
    evidence: CASE,
  },
  {
    id: 'KF-9', category: 'keyframes', kind: 'roundtrip',
    operation: '动态跟踪/稳定（写入位移关键帧）',
    producer: 'lib/tracking withTranslate → ProjectView putTracking → props.motion（一次编辑）',
    undo: 'motion 字段（根 keyframes 一并）前后差异',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'KF-10', category: 'keyframes', kind: 'roundtrip',
    operation: '动作预设（入场/出场/循环）',
    producer: 'src/clip-motion.mjs withPreset + 预设关键帧 → ProjectView put（keyframes + props.style 一次编辑）',
    undo: 'style 与根 keyframes 一起还原',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },

  /* ── 效果 ─────────────────────────────────────────────────────────────── */
  {
    id: 'FX-1', category: 'effects', kind: 'roundtrip',
    operation: '添加效果',
    producer: 'FxA 面板 addEffect → lib/effects add → use-film commitChain(fields.fx)',
    undo: 'fx 字段整体前后差异',
    protection: '可逆；智能体写入的冲突步被丢弃',
    evidence: CASE,
  },
  {
    id: 'FX-2', category: 'effects', kind: 'roundtrip',
    operation: '在指定位置插入效果',
    producer: 'addEffect(at) → insertAt → commitChain',
    undo: 'fx 字段整体前后差异',
    protection: '可逆',
    evidence: CASE,
  },
  {
    id: 'FX-3', category: 'effects', kind: 'roundtrip',
    operation: '移除效果',
    producer: 'EffectCard 移除 → remove → commitChain',
    undo: 'fx 字段整体前后差异',
    protection: '可逆',
    evidence: CASE,
  },
  {
    id: 'FX-4', category: 'effects', kind: 'roundtrip',
    operation: '启用/停用效果',
    producer: 'EffectCard 开关 → toggle → commitChain',
    undo: 'fx 字段整体前后差异',
    protection: '可逆',
    evidence: CASE,
  },
  {
    id: 'FX-5', category: 'effects', kind: 'roundtrip',
    operation: '效果排序（上移/下移/拖拽）',
    producer: 'EffectCard 拖拽 → reorder → commitChain',
    undo: 'fx 字段整体前后差异',
    protection: '可逆',
    evidence: CASE,
  },
  {
    id: 'FX-6', category: 'effects', kind: 'roundtrip',
    operation: '改效果参数',
    producer: 'EffectCard 滑杆 → updateParam → commitChain',
    undo: 'fx 字段整体前后差异',
    protection: '可逆',
    evidence: CASE,
  },
  {
    id: 'FX-7', category: 'effects', kind: 'roundtrip',
    operation: '重置效果参数',
    producer: 'EffectCard 重置 → reset → commitChain',
    undo: 'fx 字段整体前后差异',
    protection: '可逆',
    evidence: CASE,
  },
  {
    id: 'FX-8', category: 'effects', kind: 'roundtrip',
    operation: '固定效果参数（画面框/不透明度直接进 clip）',
    producer: 'EffectCard 固定项 → lib/effects/fixed-mapping fixedEditsOf → ProjectView edit（props 编辑）',
    undo: '被改字段的前后差异',
    protection: '锁定轨道由 lockedEdits 拦下',
    evidence: CASE,
  },
  {
    id: 'FX-9', category: 'effects', kind: 'roundtrip',
    operation: '保存效果预设',
    producer: 'FxA 保存预设 → presetFromChain → use-film edit([{ op: \'fxPresets\' }])',
    undo: 'fxPresets 对象前后差异（空列表即文档的“没有预设”）',
    protection: '可逆；不写回',
    evidence: CASE,
  },
  {
    id: 'FX-10', category: 'effects', kind: 'roundtrip',
    operation: '删除效果预设',
    producer: 'FxA 删除预设 → deletePreset → edit(fxPresets)',
    undo: 'fxPresets 对象前后差异',
    protection: '可逆',
    evidence: CASE,
  },
  {
    id: 'FX-11', category: 'effects', kind: 'roundtrip',
    operation: '重命名效果预设',
    producer: 'FxA 重命名 → renamePreset → edit(fxPresets)',
    undo: 'fxPresets 对象前后差异',
    protection: '可逆',
    evidence: CASE,
  },
  {
    id: 'FX-12', category: 'effects', kind: 'roundtrip',
    operation: '应用效果预设',
    producer: 'FxA 应用 → applyPreset 合并链 → commitChain(fields.fx)',
    undo: 'fx 字段整体前后差异',
    protection: '可逆；版本不兼容时拒绝（不产生步）',
    evidence: CASE,
  },

  /* ── 图层 ─────────────────────────────────────────────────────────────── */
  {
    id: 'LY-1', category: 'layers', kind: 'roundtrip',
    operation: '图层移动/缩放/旋转',
    producer: '画面拖拽/检查器 → lib/film-overrides nextOverrides → ProjectView commitOverride（props.overrides）',
    undo: 'overrides 列表整体前后差异',
    protection: '锁定轨道由 lockedEdits/anyLocked 拦下（检查器只读）',
    evidence: CASE,
  },
  {
    id: 'LY-2', category: 'layers', kind: 'roundtrip',
    operation: '图层重命名',
    producer: '图层面板 → lib/graphics/layers renamePatch → nextOverrides → edit',
    undo: 'overrides 列表整体前后差异',
    protection: '锁定轨道拦下',
    evidence: CASE,
  },
  {
    id: 'LY-3', category: 'layers', kind: 'roundtrip',
    operation: '图层套用命名样式',
    producer: '图层面板 → stylePatch → nextOverrides → edit',
    undo: 'overrides 列表整体前后差异',
    protection: '锁定轨道拦下',
    evidence: CASE,
  },
  {
    id: 'LY-4', category: 'layers', kind: 'roundtrip',
    operation: '删除图层（含其移动/样式/组件属性）',
    producer: '图层面板/Delete → lib/layer-delete withDeleted + propsWithoutDeleted → 一次 edit',
    undo: 'overrides（与其组件属性）整体前后差异',
    protection: '锁定轨道拦下；页面文件本身从不改写',
    evidence: CASE,
  },
  {
    id: 'LY-5', category: 'layers', kind: 'roundtrip',
    operation: '页面组件属性（data-props：把图层变成可填的字段）',
    producer: 'lib/component-props propsAttr → ProjectView writeClipProps → editBlocks({ prop: \'props\' })',
    undo: 'props 字段还原',
    protection: '锁定轨道拦下；页面文件本身从不改写',
    evidence: CASE,
  },

  /* ── 过渡 ─────────────────────────────────────────────────────────────── */
  {
    id: 'TR-1', category: 'transitions', kind: 'roundtrip',
    operation: '添加过渡（溶解/划像/动作…）',
    producer: 'ProjectView askTransition → lib/transitions planTransition → ProjectView edit（淡入淡出 + 样式一次写）',
    undo: '各被改片段字段的前后差异（含拆分的合成片段与关键帧）',
    protection: 'planTransition 对锁定轨道返回 locked，不产生步',
    evidence: CASE,
  },
  {
    id: 'TR-2', category: 'transitions', kind: 'roundtrip',
    operation: '调整过渡时长',
    producer: 'askTransition(resize) → planResizeTransition → edit',
    undo: '字段差异',
    protection: '锁定轨道返回 locked',
    evidence: CASE,
  },
  {
    id: 'TR-3', category: 'transitions', kind: 'roundtrip',
    operation: '移除过渡',
    producer: 'askTransition(remove) → planRemoveTransition → edit',
    undo: '字段差异（拆开的头/尾合并回去）',
    protection: '锁定轨道返回 locked',
    evidence: CASE,
  },
  {
    id: 'TR-4', category: 'transitions', kind: 'roundtrip',
    operation: '自动交叉淡化（整条时间线/选中段）',
    producer: 'ProjectView 菜单 → lib/automatic-crossfades planAutomaticCrossfades → edit',
    undo: '整批被改片段字段的前后差异',
    protection: '锁定轨道不参与（规划阶段跳过）',
    evidence: CASE,
  },
  {
    id: 'TR-5', category: 'transitions', kind: 'roundtrip',
    operation: '带动作的过渡（过渡 + 出入场样式，一次编辑）',
    producer: 'planTransition 的淡入淡出 + lib/clip-presets withCutMove 的 style，同一个 edit',
    undo: '字段差异（含 style 与关键帧）',
    protection: '锁定轨道返回 locked',
    evidence: CASE,
  },

  {
    id: 'TR-6', category: 'transitions', kind: 'roundtrip',
    operation: '曲线张力（拖圆点、右键平滑曲线/单曲线、双击复位）',
    producer: 'CrossfadeOverlay 的圆点 → lib/crossfade-view rampCurveEdits → edit（一次拖动一个 op）',
    undo: '字段差异（own 条目的 curve；fade 不动，解链后两边可不同）',
    protection: '值域 −1…1、没有 fade 就拒绝；解链允许不互补，校验不替人修成互补',
    evidence: CASE,
  },

  /* ── 落位 ─────────────────────────────────────────────────────────────── */
  {
    id: 'PL-1', category: 'placement', kind: 'roundtrip',
    operation: '拖入素材（插入落位，后续片段后移）',
    producer: 'lib/media-place placeMedia(mode: insert) → lib/timeline/placement → edit',
    undo: '插入片段的移除 + 被推片段位置字段的还原',
    protection: '目标轨道锁定返回 locked',
    evidence: CASE,
  },
  {
    id: 'PL-2', category: 'placement', kind: 'roundtrip',
    operation: '拖入素材（覆盖落位：裁剪/打孔/替换）',
    producer: 'placeMedia(mode: overwrite) → placement plan → edit',
    undo: '字段差异（被裁剪/删除的原片段整条还原）',
    protection: '目标轨道锁定返回 locked',
    evidence: CASE,
  },
  {
    id: 'PL-3', category: 'placement', kind: 'roundtrip',
    operation: '直接放置（place：不推不裁）',
    producer: 'placeMedia(mode: place) → placement plan → edit',
    undo: '字段差异',
    protection: '目标轨道锁定返回 locked',
    evidence: CASE,
  },
  {
    id: 'PL-4', category: 'placement', kind: 'guard',
    operation: '落位计划自身的撤销/重做（模型层）',
    producer: 'lib/timeline/placement applyPlacement / invertPlacementOps',
    undo: 'invertPlacementOps 逐条反做（倒序）',
    protection: 'insert/remove/trim/move/split/punch 可逆；merge 不可逆（由调用方避免）',
    evidence: CASE,
  },

  /* ── 对齐 ─────────────────────────────────────────────────────────────── */
  {
    id: 'AL-1', category: 'align', kind: 'roundtrip',
    operation: '检查器把单个图层对齐到画面',
    producer: 'FilmInspector AlignBar → 目标框计算 → commitOverride（props.overrides）',
    undo: 'overrides 列表整体前后差异',
    protection: '锁定轨道拦下（inspectorLocked）',
    evidence: CASE,
  },
  {
    id: 'AL-2', category: 'align', kind: 'roundtrip',
    operation: '多选图层对齐（含对齐到画面/锚点）',
    producer: 'lib/graphics/align alignOps → 一次 edit',
    undo: 'overrides 列表整体前后差异',
    protection: '锁定轨道拦下',
    evidence: CASE,
  },
  {
    id: 'AL-3', category: 'align', kind: 'roundtrip',
    operation: '多选图层等距分布',
    producer: 'lib/graphics/align alignOps(axis 分布) → 一次 edit',
    undo: 'overrides 列表整体前后差异',
    protection: '锁定轨道拦下',
    evidence: CASE,
  },

  /* ── 模板实例 ─────────────────────────────────────────────────────────── */
  {
    id: 'TP-1', category: 'templates', kind: 'roundtrip',
    operation: '把模板放进时间线（一个实例，多片段）',
    producer: '模板库拖入 → 多个 insert（同一次 edit）',
    undo: '新增片段全部移除',
    protection: '目标轨道锁定返回 locked',
    evidence: CASE,
  },
  {
    id: 'TP-2', category: 'templates', kind: 'roundtrip',
    operation: '替换模板文字',
    producer: '模板控件 → lib/template-controls withText → nextOverrides → edit',
    undo: 'overrides 列表整体前后差异',
    protection: '锁定轨道拦下',
    evidence: CASE,
  },
  {
    id: 'TP-3', category: 'templates', kind: 'roundtrip',
    operation: '替换模板图片',
    producer: '模板控件 → withImage → nextOverrides → edit',
    undo: 'overrides 列表整体前后差异',
    protection: '锁定轨道拦下',
    evidence: CASE,
  },
  {
    id: 'TP-4', category: 'templates', kind: 'roundtrip',
    operation: '改模板变量（主题色等）',
    producer: '模板控件 → withVar → nextOverrides → edit',
    undo: 'overrides 列表整体前后差异',
    protection: '锁定轨道拦下',
    evidence: CASE,
  },
  {
    id: 'TP-5', category: 'templates', kind: 'roundtrip',
    operation: '模板实例重定时（换 part 与时长）',
    producer: 'ProjectView retimedTemplate → props.src/start/end 一次编辑（新 part 留在磁盘，工程只指回去）',
    undo: 'src 与时长字段还原',
    protection: '锁定轨道拦下',
    evidence: CASE,
  },

  /* ── 时间线基础操作（同属当前可撤销操作） ─────────────────────────────── */
  {
    id: 'TL-1', category: 'timeline', kind: 'roundtrip',
    operation: '删除片段',
    producer: 'ProjectView 删除 → { op: \'remove\' } → edit',
    undo: '被删片段整条放回原轨道与位置',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-2', category: 'timeline', kind: 'roundtrip',
    operation: '在播放头分割片段',
    producer: 'ProjectView 分割 → { op: \'split\' } → edit',
    undo: '右段移除、左段时长还原',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-3', category: 'timeline', kind: 'roundtrip',
    operation: '复制/粘贴片段',
    producer: 'ProjectView 粘贴 → { op: \'insert\', from } → edit',
    undo: '新增片段移除',
    protection: '目标轨道锁定返回 locked；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-4', category: 'timeline', kind: 'roundtrip',
    operation: '移动片段（拖拽/方向键微调）',
    producer: 'lib/timeline-edit planMove（拖拽与微调共用）→ edit',
    undo: '位置字段与因让位被移动的片段一起还原',
    protection: '锁定轨道不进入拖拽；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-5', category: 'timeline', kind: 'roundtrip',
    operation: '波纹修剪（头/尾）',
    producer: 'lib/timeline-edit planRippleTrim → edit',
    undo: '时长与后续片段位置一起还原',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-6', category: 'timeline', kind: 'roundtrip',
    operation: '淡入/淡出（含拖拽淡变手柄）',
    producer: 'lib/clip-fade fadeEdits + fadeOp → edit',
    undo: 'fade 字段还原',
    protection: '锁定轨道与隐藏轨道不写；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-7', category: 'timeline', kind: 'roundtrip',
    operation: '链接/取消链接片段',
    producer: 'lib/timeline-edit planLink / planUnlink → edit',
    undo: 'link 字段还原（含图标与成组关系）',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-8', category: 'timeline', kind: 'roundtrip',
    operation: '改速度',
    producer: 'lib/timeline-edit planSpeed → edit',
    undo: 'speed 与时长、后续位置一起还原',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-9', category: 'timeline', kind: 'roundtrip',
    operation: '时间重映射（速度曲线）',
    producer: 'lib/timeline-edit planTimeRemap → edit',
    undo: 'timeRemap 字段还原',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-10', category: 'timeline', kind: 'roundtrip',
    operation: '添加字幕轨',
    producer: 'ProjectView 字幕 → { op: \'captions\' } → edit',
    undo: '整条字幕轨移除',
    protection: '可逆',
    evidence: CASE,
  },
  {
    id: 'TL-11', category: 'timeline', kind: 'roundtrip',
    operation: '删除字幕轨',
    producer: 'ProjectView 字幕 → { op: \'uncaptions\' } → edit',
    undo: '字幕轨按原位置与开关放回',
    protection: '可逆',
    evidence: CASE,
  },
  {
    id: 'TL-12', category: 'timeline', kind: 'roundtrip',
    operation: '删除整条轨道（其全部片段，一次编辑）',
    producer: 'ProjectView 轨道菜单 delete-track → 多个 remove 同一 edit',
    undo: '全部片段按原顺序放回',
    protection: '锁定轨道菜单禁用（DG-4）；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-13', category: 'timeline', kind: 'roundtrip',
    operation: '轨道重排（拖动轨头）',
    producer: 'ProjectView 轨道拖动 → { op: \'reorder\' } → edit',
    undo: '轨道顺序还原',
    protection: '锁定轨道不参与；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-14', category: 'timeline', kind: 'roundtrip',
    operation: '轨道开关（锁定/隐藏/静音）',
    producer: 'ProjectView 轨头开关 → { op: \'track\' } → edit',
    undo: '开关字段还原',
    protection: '开关本身在锁定轨道上仍可用（只锁片段内容）',
    evidence: CASE,
  },
  {
    id: 'TL-15', category: 'timeline', kind: 'roundtrip',
    operation: '改舞台尺寸（竖屏/横屏）',
    producer: 'ProjectView 舞台尺寸 → { op: \'stage\' } → edit',
    undo: '尺寸还原',
    protection: '可逆',
    evidence: CASE,
  },
  {
    id: 'TL-16', category: 'timeline', kind: 'roundtrip',
    operation: '解除复合（把复合里的片段放回时间线，一次编辑）',
    producer: 'ProjectView 解除复合 → 多个 insert 同一 edit',
    undo: '放回的片段全部移除',
    protection: '目标轨道锁定返回 locked；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-17', category: 'timeline', kind: 'roundtrip',
    operation: '启用/停用片段',
    producer: 'ProjectView 片段菜单 → props.disabled（一次编辑）',
    undo: 'disabled 字段还原',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-18', category: 'timeline', kind: 'roundtrip',
    operation: '音量/静音',
    producer: 'ProjectView 音频菜单/检查器 → props.volume / props.muted',
    undo: '字段还原',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-19', category: 'timeline', kind: 'roundtrip',
    operation: '把片段送到上/下一轨（trackOrder）',
    producer: 'ProjectView 片段菜单 → props.trackOrder',
    undo: '位置与轨道顺序还原',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-20', category: 'timeline', kind: 'roundtrip',
    operation: '变声（改增益曲线并落一条新音轨）',
    producer: 'ProjectView 变声 → props.volume + insert 同一 edit',
    undo: '曲线还原、新轨移除',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-21', category: 'timeline', kind: 'roundtrip',
    operation: '分离音频（画面与声音拆开）',
    producer: 'lib/timeline-edit planDetachAudio → 同一 edit',
    undo: '静音与链接字段还原、新音轨移除',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-22', category: 'timeline', kind: 'roundtrip',
    operation: '复合（多片段并成一个复合片段）',
    producer: 'studio/server/compound.mjs compoundOf → 先写 parts/ 再一次 edit（新 part 留在磁盘，工程指回去）',
    undo: '复合片段移除、原片段放回',
    protection: '目标轨道锁定返回 locked；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-23', category: 'timeline', kind: 'roundtrip',
    operation: '轨道整理（压缩空轨）',
    producer: 'lib/organize-tracks organizeTracks → 一条 track-layout 编辑',
    undo: '轨道布局还原',
    protection: '锁定轨与保护片段不参与；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-24', category: 'timeline', kind: 'roundtrip',
    operation: '多机位成片（按机位切段放回）',
    producer: 'components/multicam/MulticamDialog → src/multicam.mjs segmentsToClips → 多个 insert 同一 edit',
    undo: '新增片段全部移除',
    protection: '目标轨道锁定返回 locked；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-25', category: 'timeline', kind: 'roundtrip',
    operation: 'AI 音频分离落位（几轨 stems 落到原片段下方）',
    producer: 'ProjectView placeSeparatedStems → 多个 insert（track.insert）同一 edit',
    undo: '新增音轨与片段全部移除',
    protection: '目标轨道锁定返回 locked；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-26', category: 'timeline', kind: 'roundtrip',
    operation: 'AI 抠像（换片段样式指向抠好的画面）',
    producer: 'ProjectView 抠像 → lib/cutout cutoutStyle → props.style 一次编辑',
    undo: 'style 还原（原画面回来）',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-27', category: 'timeline', kind: 'roundtrip',
    operation: 'AI 续写/补画面（在片段后补一段）',
    producer: 'ProjectView 续写 → insert（含让位 room 的移动）同一 edit',
    undo: '补入片段移除、让位片段回去',
    protection: '目标轨道锁定返回 locked；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-28', category: 'timeline', kind: 'roundtrip',
    operation: '就地改文字/字幕',
    producer: 'ProjectView 就地编辑 → lib/template-controls withText → props.overrides（字幕为 uncaptions/captions 文件另写，工程一次步）',
    undo: 'overrides 还原',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-29', category: 'timeline', kind: 'roundtrip',
    operation: '替换片段素材',
    producer: 'ProjectView 替换 → props.src（一次编辑）',
    undo: 'src 还原（原素材回来）',
    protection: '锁定轨道拦下；可逆',
    evidence: CASE,
  },
  {
    id: 'TL-30', category: 'timeline', kind: 'guard',
    operation: '标记（添加/改名/删除/换色）',
    producer: 'lib/markers addMarker 等 → use-editor-tools saveMarkers → record(\'history.stepMarker\', { undo, redo })',
    undo: 'outside 步：⌘Z 调它的 undo 写回标记文件，写不进去（别处改过）则丢弃该步并说明',
    protection: '解码后不可撤销的标记文件改动不会静默覆盖（失败即丢弃并提示）',
    evidence: CASE,
  },
  {
    id: 'TL-31', category: 'timeline', kind: 'guard',
    operation: '复制/粘贴图层（另写出页面文件）',
    producer: 'ProjectView 画面复制粘贴 → 先写复制的页面文件，再 edit(ops, \'history.stepPaste\', outside)',
    undo: 'outside 步先撤 film 步、再删新写的页面；写不回去则整体丢弃',
    protection: '先 film 后文件，两步不会只回一半',
    evidence: CASE,
  },
  {
    id: 'TL-32', category: 'timeline', kind: 'guard',
    operation: '改字幕内容/时间（字幕文件）',
    producer: 'lib/caption-tracks writeCaptionTrack(s) → configureCaptionTracks({ record: film.record })',
    undo: 'outside 步写回上一版字幕；写不回则丢弃该步并说明',
    protection: '字幕文件被别处改过时不静默覆盖',
    evidence: CASE,
  },

  /* ── 危险操作保护 ─────────────────────────────────────────────────────── */
  {
    id: 'DG-1', category: 'protection', kind: 'guard',
    operation: '锁定轨道上的片段编辑被拒绝',
    producer: 'lib/track-lock lockedEdits / anyLocked（时间线、画面、方向键、检查器、就地输入共用）',
    undo: '不产生步',
    protection: '锁定：片段字段一律拦下，轨道自身开关（locked/hidden/muted/trackOrder）放行',
    evidence: CASE,
  },
  {
    id: 'DG-2', category: 'protection', kind: 'guard',
    operation: '锁定轨道上的过渡被拒绝',
    producer: 'lib/transitions planTransition/planResize/planRemove 的 lockedIn',
    undo: '不产生步（返回 locked，界面提示）',
    protection: '过渡规划阶段即拒绝，不写文件',
    evidence: CASE,
  },
  {
    id: 'DG-3', category: 'protection', kind: 'guard',
    operation: '锁定轨道上的落位被拒绝',
    producer: 'lib/timeline/placement plan（placeMedia 透传 reason: locked）',
    undo: '不产生步',
    protection: '落位规划阶段即拒绝',
    evidence: CASE,
  },
  {
    id: 'DG-4', category: 'protection', kind: 'guard',
    operation: '锁定轨道的“删除轨道”菜单禁用并标为危险',
    producer: 'ProjectView 轨道头菜单：disabled: Boolean(track.locked) + danger + hint',
    undo: '不可触发',
    protection: '菜单层禁用',
    evidence: CASE,
  },
  {
    id: 'DG-5', category: 'protection', kind: 'guard',
    operation: '智能体写入期间禁用工具栏撤销/重做与历史跳转',
    producer: 'ProjectView timelineHistory：canUndo/canRedo/step/rollbackTo 全受 structureLocked 约束',
    undo: '不执行（提示 lockedHint）',
    protection: '写入锁',
    evidence: CASE,
  },
  {
    id: 'DG-6', category: 'protection', kind: 'guard',
    operation: '智能体写入期间禁用键盘撤销/重做',
    producer: 'ProjectView keyNowRef 的 undo/redo 分支：structureLocked 时 lockNote 并返回',
    undo: '不执行（提示 lockedHint）',
    protection: '写入锁（与工具栏同一扇门）',
    evidence: CASE,
  },
  {
    id: 'DG-7', category: 'protection', kind: 'guard',
    operation: '智能体改到的片段：撤销步安全丢弃并说明',
    producer: 'editor/steps pushStep 的 conflict 判定；use-film 的 undo 在应用失败时 dropStep',
    undo: '该步不应用、标为 discarded，界面说明',
    protection: '冲突安全（不会把智能体的改动覆盖掉）',
    evidence: CASE,
  },
  {
    id: 'DG-8', category: 'protection', kind: 'guard',
    operation: '新编辑清空重做；无可撤销时撤销为空操作',
    producer: 'editor/steps pushStep（清空 undone）/ moveStep / dropStep',
    undo: '历史边界',
    protection: '历史边界正确（不会撤销到不存在的步）',
    evidence: CASE,
  },
  {
    id: 'DG-9', category: 'protection', kind: 'guard',
    operation: '恢复被智能体冲突丢弃的编辑',
    producer: 'ProjectView 恢复 → 把丢弃步的 ops 重新 edit（重新记一步）',
    undo: '恢复本身也是一步，可再撤销',
    protection: '恢复前可看到被丢了几步（undoneCount），恢复不是静默覆盖',
    evidence: CASE,
  },
];
