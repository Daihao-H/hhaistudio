/**
 * The inspector's fields, one kind of control per kind of value, the same wherever a value shows: a number (dragged
 * by its mark, stepped by the arrow keys, typed with arithmetic and units — see lib/field-input), a slider beside a
 * number for what is judged by eye, a row of choices, a color, a menu. And the section they sit in: titled, folded
 * away and back (each section remembers it), with an action or two beside its title.
 *
 * Every number field **paints first, then writes**: while it is dragged or typed only the picture changes
 * (`onPreview`); letting go, Enter, Tab or leaving the field commits (`onCommit`); Esc gives up (`onRevert`).
 *
 * A field may stand for several things at once (several clips): it then says "Mixed" when they differ, and what is
 * typed or dragged goes to each — `apply` turns each one's own value into its new one (`+20` moves each by 20).
 */
import * as React from 'react';
import { ChevronRight, Minus, Plus } from 'lucide-react';

import { useT } from '@/i18n';
import { applyFieldInput, parseFieldInput, type FieldContext } from '@/lib/field-input';
import { bumpValue, dragTravel, pressDrags, pressResets, scrubFromMove, wheelAdjust, wheelPixels } from '@/lib/inspect-scrub';
import { MIXED, type Mixed } from '@/lib/mixed';
import { metricCss, parseMetric, showMetric, stepMetric, type Metric, type MetricKind } from '@/lib/type-metrics';
import { Tooltip } from './Tooltip';
import { Popover } from './Popover';
import { ColorPicker } from './ColorPicker';
import { MenuSelect } from './MenuSelect';
import { inspectorFieldVisible, inspectorTabForSection } from '@/lib/inspector-sections';
import { InspectorEditable, InspectorWorkspaceContext, requestInspectorSection } from './InspectorWorkspace';

/* ───────────────────────────── skin ───────────────────────────── */

/**
 * A field: light fill, no border; a thin edge on hover, the accent ring on focus.
 * `w-full` lives on `FIELD` only — in a `grid-cols-[1fr_auto]` row a 100%-wide
 * child contributes nothing to intrinsic sizing, so an icon button that asked
 * for `w-8` still collapsed to 0 and became invisible-but-focusable. Fixed-size
 * fields must use `FIELD_FIXED` instead.
 */
export const FIELD_BASE = 'group/field @container relative flex h-[26px] min-w-0 items-center overflow-hidden rounded-[6px] bg-[var(--bg-field)] ring-1 ring-inset ring-transparent transition-[box-shadow,background-color] hover:ring-[var(--border)] focus-within:bg-[var(--bg-panel)] focus-within:ring-[1.5px] focus-within:ring-[var(--accent)]';
export const FIELD = `${FIELD_BASE} w-full`;
export const FIELD_FIXED = FIELD_BASE;
export const INPUT = 'h-[26px] min-w-0 flex-1 border-0 bg-transparent pr-2 text-[11px] text-[var(--text)] outline-none tabular-nums placeholder:text-[var(--text-faint)]';
const PREFIX = 'flex h-[26px] w-[22px] shrink-0 select-none items-center justify-center text-[11px] text-[var(--text-faint)]';
/** A one-icon button in a header or beside a section title. */
export const HEAD_BTN = 'flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-40';
export const ICON = 13;

export { MIXED, type Mixed };

/** Turns a thing's own value into its new one (one value typed for all, or a change of each). */
export type FieldApply = (base: number) => number;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/* ───────────────────────────── section ───────────────────────────── */

const CLOSED_KEY = 'openfilm.inspector.closed';
const closedListeners = new Set<() => void>();
let closedCache: Record<string, boolean> | null = null;

function readClosed(): Record<string, boolean> {
  if (closedCache) return closedCache;
  try {
    const raw = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '{}') as unknown;
    closedCache = raw && typeof raw === 'object' ? raw as Record<string, boolean> : {};
  } catch {
    closedCache = {};
  }
  return closedCache;
}

function writeClosed(id: string, closed: boolean): void {
  closedCache = { ...readClosed(), [id]: closed };
  try { localStorage.setItem(CLOSED_KEY, JSON.stringify(closedCache)); } catch { /* private window: this session only */ }
  for (const fn of closedListeners) fn();
}

/** Unfold a section (a clip menu's Mask opens the inspector there); `data-section` finds it to scroll to. */
export function openSection(id: string): void {
  if (readClosed()[id] !== false) writeClosed(id, false);
  requestInspectorSection(id);
}

function useSectionClosed(id: string, closedByDefault: boolean): [boolean, (v: boolean) => void] {
  const closed = React.useSyncExternalStore(
    (fn) => { closedListeners.add(fn); return () => { closedListeners.delete(fn); }; },
    () => readClosed()[id] ?? closedByDefault,
    () => closedByDefault,
  );
  return [closed, (v) => writeClosed(id, v)];
}

/**
 * A section: its title folds it away (remembered per section, for every selection alike), `aside` holds its actions
 * (reset, add) and stays while folded. `bare`: the one section of its category, which names it: no title, no folding,
 * no line under it, its actions over its fields.
 */
export function Section({
  id, title, aside, closedByDefault = false, bare = false, children,
}: {
  /** Which section, for remembering it folded: the same id for a clip's and a layer's. */
  id: string;
  title: string;
  aside?: React.ReactNode;
  closedByDefault?: boolean;
  bare?: boolean;
  children: React.ReactNode;
}) {
  const [closed, setClosed] = useSectionClosed(id, closedByDefault);
  const workspace = React.useContext(InspectorWorkspaceContext);
  const register = workspace?.register;
  const remove = workspace?.remove;
  React.useLayoutEffect(() => {
    register?.(id);
    return () => remove?.(id);
  }, [id, register, remove]);
  const visible = !workspace || inspectorTabForSection(id) === workspace.active;
  const expanded = !closed;
  if (bare) {
    return (
      <section data-section={id} data-bare="" hidden={!visible} aria-label={title} className="px-3 py-2">
        <InspectorEditable>
          <div className="flex flex-col gap-2 pb-1">
            {aside ? <div className="flex items-center justify-end gap-0.5">{aside}</div> : null}
            {children}
          </div>
        </InspectorEditable>
      </section>
    );
  }
  return (
    <section data-section={id} data-inspector-folded={!expanded} hidden={!visible} className="border-t border-[var(--border)] px-3 py-2">
      <div className="flex h-6 items-center gap-1">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setClosed(!closed)}
          className={`-ml-1 flex h-6 min-w-0 flex-1 items-center gap-0.5 rounded-[6px] pl-0.5 text-left text-[11px] font-semibold transition hover:text-[var(--text)] ${!expanded ? 'text-[var(--text-muted)]' : 'text-[var(--text)]'}`}
        >
          <ChevronRight size={11} className={`shrink-0 text-[var(--text-faint)] transition-transform ${expanded ? 'rotate-90' : ''}`} />
          <span className="truncate">{title}</span>
        </button>
        {aside ? <InspectorEditable><div className="flex shrink-0 items-center gap-0.5">{aside}</div></InspectorEditable> : null}
      </div>
      {expanded ? <InspectorEditable><div className="mt-1.5 flex flex-col gap-2 pb-1">{children}</div></InspectorEditable> : null}
    </section>
  );
}

/** The small button beside a section title (reset, add, and the like). */
export function SectionAction({ label, onClick, children, disabled }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <Tooltip label={label}>
      <button type="button" aria-label={label} onClick={onClick} disabled={disabled} className={`${HEAD_BTN} h-5 w-5`}>
        {children}
      </button>
    </Tooltip>
  );
}

/** Fields side by side (two by default). */
export function Row({ children, cols = 2 }: { children: React.ReactNode; cols?: 2 | 3 }) {
  const grid = cols === 3 ? 'grid-cols-3' : 'grid-cols-2';
  return <div className={`grid ${grid} gap-1.5`}>{children}</div>;
}

/** A small heading inside a section, over the fields it names, with its own actions on the right. */
export function SubLabel({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="flex h-5 items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
      <span className="truncate">{children}</span>
      {aside ? <span className="flex shrink-0 items-center gap-0.5">{aside}</span> : null}
    </div>
  );
}

/* ───────────────────────────── number ───────────────────────────── */

/** The unit marks a field takes when typed, by the unit it shows. */
function unitMarks(unit: string | undefined): string[] {
  if (unit === '°') return ['°', 'deg'];
  if (unit === '×') return ['×', 'x'];
  return [];
}

/** The fields in the panel a Tab goes between, in order. */
function stepFocus(from: HTMLInputElement, back: boolean): void {
  const panel = from.closest('[data-film-inspector]');
  if (!panel) return;
  const fields = [...panel.querySelectorAll<HTMLInputElement>('input[data-insp-field]')].filter((el) => !el.matches(':disabled') && inspectorFieldVisible(el));
  const at = fields.indexOf(from);
  const next = fields[at + (back ? -1 : 1)];
  if (next) { next.focus(); next.select(); } else from.blur();
}

/* Alt held anywhere: a field's mark offers the fine (÷10) drag and the default while it is (see `useAltHeld`).
   One listener for every field on screen, and none on a server render. */
let altHeld = false;
const altListeners = new Set<() => void>();
const readAltHeld = () => altHeld;
const onAltKey = (e: KeyboardEvent) => setAltHeld(e.altKey);
const dropAlt = () => setAltHeld(false);
function setAltHeld(next: boolean): void {
  if (altHeld === next) return;
  altHeld = next;
  for (const fn of altListeners) fn();
}
function watchAltHeld(fn: () => void): () => void {
  altListeners.add(fn);
  if (altListeners.size === 1 && typeof window !== 'undefined') {
    window.addEventListener('keydown', onAltKey, true);
    window.addEventListener('keyup', onAltKey, true);
    window.addEventListener('blur', dropAlt);
  }
  return () => {
    altListeners.delete(fn);
    if (altListeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener('keydown', onAltKey, true);
      window.removeEventListener('keyup', onAltKey, true);
      window.removeEventListener('blur', dropAlt);
    }
  };
}

/** Whether Alt is down now: what turns the mark's cursor into a drag handle, and only then. */
function useAltHeld(): boolean {
  return React.useSyncExternalStore(watchAltHeld, readAltHeld, () => false);
}

/**
 * A number: drag it (sideways or up and down) to move the value — Shift ten times coarser, Alt ten times finer — or
 * Alt + a press that does not travel to put the default back; click into it to type; ↑↓ a step (Shift ×10, Alt ×0.1),
 * the wheel a step only while it has the focus; Tab and Shift+Tab to the next and the one before; Enter keeps, Esc
 * gives up. + / − beside it step it too.
 * Typed: `1440/2`, `+20`, `-20`, `*2`, `50%` (of `ctx.percent`), `12f`, `2.5s` (a time field), `px` dropped.
 */
export function NumField({
  label, prefix, word, value, onCommit, onPreview, onRevert, onReset, def, step = 1, min, max, unit, placeholder, ctx, format, bare, disabled, trailing,
}: {
  label: string;
  /** The mark at the left, the drag handle: a letter or a small glyph (the label's first letter by default). */
  prefix?: React.ReactNode;
  /** The whole label as the mark, for fields whose first letter says nothing (Start, Duration, In point, Speed). */
  word?: boolean;
  value: number | undefined | Mixed;
  /** `n`: the new value of a field that stands for one thing; `apply`: each thing's, for several. */
  onCommit: (n: number, apply: FieldApply) => void;
  onPreview?: (n: number, apply: FieldApply) => void;
  /**
   * Takes the preview back off the picture. Esc, an interrupted drag and an unreadable entry left behind all come
   * here — or the picture keeps a look the film does not have. Without it, the old value is previewed again.
   */
  onRevert?: () => void;
  /** A double-click on the number: back to what the value is when it is untouched (the caller writes it). */
  onReset?: () => void;
  /**
   * The number the field falls back to: Alt + a left press that does not travel writes it (a plain double-click and
   * `onReset` do the same through the caller). A field without one and without `onReset` keeps its value.
   */
  def?: number;
  step?: number;
  min?: number;
  max?: number;
  /** The gray unit after the number (`%`, `s`, `°`, `px`). Shown only; the value does not include it. */
  unit?: string;
  placeholder?: string;
  /** How what is typed reads (what 100% is, whether it is a time); `%` fields take their own unit anyway. */
  ctx?: FieldContext;
  /** How the value is shown (a timecode); typed back through `ctx`. */
  format?: (n: number) => string;
  /** No mark at the left (the number beside a slider): dragged by the slider instead. */
  bare?: boolean;
  disabled?: boolean;
  /** At the right end, after the unit: a menu of common values (font sizes). */
  trailing?: React.ReactNode;
}) {
  const t = useT();
  const mixed = value === MIXED;
  const num = typeof value === 'number' ? value : undefined;
  const shown = React.useCallback((n: number | undefined) => (n == null ? '' : format ? format(n) : String(round3(n))), [format]);
  const [raw, setRaw] = React.useState(shown(num));
  const [focused, setFocused] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const fieldRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const drag = React.useRef<{ pointerId: number; x: number; y: number; start: number; moved: boolean } | null>(null);
  /* 拖拽结束时浏览器还会补一个 click：那一下不该把框选中（拖完还停在编辑态，接着滚轮就会改值） */
  const clickedAfterDrag = React.useRef(false);
  /* while typing, don't follow the value from outside — a preview's re-render would overwrite the half-typed number;
     while dragging the mark neither: the outside value is this preview measured back, and following it jitters */
  React.useEffect(() => { if (!focused && !dragging) setRaw(shown(num)); }, [num, mixed, focused, dragging, shown]);
  const clamp = (n: number) => round3(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n)));
  const context: FieldContext = { ...(unit === '%' ? { percent: 'self' as const } : {}), ...ctx, units: unitMarks(unit) };
  /** What `text` does to a value, or null when it does not read. */
  const applyOf = (text: string): FieldApply | null => {
    const input = parseFieldInput(text, context);
    return input ? (base) => clamp(applyFieldInput(input, base)) : null;
  };
  const previewed = React.useRef(false);
  /* Esc gives up, and the blur that follows must not commit (it may come before the reverted value has rendered) */
  const cancelled = React.useRef(false);
  /* 输入法合成中的键入不算：拼音本身不是数值，既不预览也不提交（否则中文/日文输入会丢字） */
  const composing = React.useRef(false);
  /* 预览一帧最多一次：连续键入或拖动只把最新结果送上画面，避免每个按键都重绘检查器与大组件 */
  const pending = React.useRef<FieldApply | null>(null);
  const frame = React.useRef(0);
  const dropPreview = () => {
    pending.current = null;
    if (frame.current) { cancelAnimationFrame(frame.current); frame.current = 0; }
  };
  React.useEffect(() => dropPreview, []);
  const preview = (apply: FieldApply) => {
    previewed.current = true;
    pending.current = apply;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const next = pending.current;
      pending.current = null;
      if (next) onPreview?.(next(num ?? 0), next);
    });
  };
  const revert = () => {
    dropPreview();
    setRaw(shown(num));
    if (!previewed.current) return;
    previewed.current = false;
    if (onRevert) onRevert();
    else if (num != null) onPreview?.(num, () => num);
  };
  const finish = (apply: FieldApply) => {
    const next = apply(num ?? 0);
    setRaw(mixed ? '' : shown(next));
    /* once previewed, always commit: the preview moved the layer, so the measured value already equals the new one,
       and comparing against it would swallow the change — moved on the picture, never written */
    const wasPreviewed = previewed.current;
    previewed.current = false;
    dropPreview();
    if (mixed || next !== num || wasPreviewed) onCommit(next, apply);
  };
  const commit = (text = raw) => {
    if (composing.current) return;
    /* left as it was shown: nothing typed (a timecode shows frames, and reading it back would move a time to one) */
    if (text === shown(num) && !previewed.current) return;
    const apply = text.trim() === '' ? null : applyOf(text);
    if (!apply) { revert(); return; }
    finish(apply);
  };
  /* a drag or an arrow on several things: a change of each, shown as typed (`+12`) */
  const relText = (d: number) => (d >= 0 ? `+${round3(d)}` : `-${round3(-d)}`);
  /* ↑↓ 与滚轮共用：按步长加减（Shift ×10）。滚轮只在“点中”的框上生效，见下面的原生监听 */
  const nudge = (by: number): FieldApply => {
    if (mixed) {
      const sofar = /^[+-]/.test(raw) ? Number(raw) : 0;
      const delta = round3((Number.isFinite(sofar) ? sofar : 0) + by);
      const apply: FieldApply = (base) => clamp(base + delta);
      setRaw(relText(delta));
      preview(apply);
      return apply;
    }
    const typed = raw.trim() === '' ? null : applyOf(raw);
    const next = clamp((typed ? typed(num ?? 0) : (num ?? 0)) + by);
    const apply: FieldApply = () => next;
    setRaw(shown(next));
    preview(apply);
    return apply;
  };
  const nudgeRef = React.useRef(nudge);
  nudgeRef.current = nudge;
  const finishRef = React.useRef(finish);
  finishRef.current = finish;
  /* 滚轮只在框获得焦点时步进：没进编辑态就既不改值也不吃掉滚动（悬停误触正是这么来的）。滚完一拍即写回，
     不留延迟提交，也就不存在“预览了却没落盘”的中间态。React 的 onWheel 是 passive，挂在原生元素上 */
  React.useEffect(() => {
    const el = fieldRef.current;
    if (!el || disabled) return undefined;
    const onWheel = (e: WheelEvent) => {
      const by = wheelAdjust(inputRef.current === document.activeElement, wheelPixels(e), step, { shift: e.shiftKey });
      if (by == null) return;
      e.preventDefault();
      finishRef.current(nudgeRef.current(by));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [disabled, step]);
  /* 拖动时整页显示四向箭头，并关掉文本选择，拖出字段也不会选中别处 */
  React.useEffect(() => {
    if (!dragging) return undefined;
    const cursor = document.body.style.cursor;
    const select = document.body.style.userSelect;
    document.body.style.cursor = 'move';
    document.body.style.userSelect = 'none';
    return () => { document.body.style.cursor = cursor; document.body.style.userSelect = select; };
  }, [dragging]);
  const scrubTo = (d: { start: number }, dx: number, dy: number, mods: { shift: boolean; alt: boolean }): FieldApply => {
    if (mixed) {
      const delta = scrubFromMove(0, dx, dy, step, mods);
      setRaw(relText(delta));
      return (base) => clamp(base + delta);
    }
    const next = clamp(scrubFromMove(d.start, dx, dy, step, mods));
    setRaw(shown(next));
    return () => next;
  };
  /* 一键回默认：Alt + 点一下（不拖动）。有 def 就写 def，否则交给调用方的 onReset（写 null / 清覆盖那种） */
  const resetToDefault = (): boolean => {
    if (def != null) {
      finish(() => clamp(def));
      return true;
    }
    if (onReset) {
      cancelled.current = true;
      setRaw('');
      onReset();
      return true;
    }
    return false;
  };
  const startPress = (e: React.PointerEvent<HTMLElement>) => {
    if (disabled || e.currentTarget.closest('fieldset:disabled')) return;
    /* 左键按下就是拖拽的起点（2026-12-23 去掉了 Alt 门）：按住不动松手仍是“点了一下”，进编辑并全选 */
    if (!pressDrags(e)) return;
    e.preventDefault();
    const typed = applyOf(raw);
    drag.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      start: !mixed && typed && raw !== '' ? typed(num ?? 0) : (num ?? 0),
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const movePress = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    /* 3px 以内还是“点了一下”，避免手抖把点击变成拖拽；上下左右都算 */
    if (!d.moved && Math.abs(dx) <= 3 && Math.abs(dy) <= 3) return;
    d.moved = true;
    setDragging(true);
    preview(scrubTo(d, dx, dy, { shift: e.shiftKey, alt: e.altKey }));
  };
  const endPress = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!d.moved) {
      /* 没拖动就是点了一下：Alt 是回默认值，否则进编辑并全选，可以直接键入新值 */
      if (pressResets(e) && resetToDefault()) return;
      inputRef.current?.focus();
      inputRef.current?.select();
      return;
    }
    /* 拖完的那一下 click 不该再把框选中（浏览器不总把它吃掉）：见前缀的 onClick */
    clickedAfterDrag.current = true;
    finish(scrubTo(d, e.clientX - d.x, e.clientY - d.y, { shift: e.shiftKey, alt: e.altKey }));
  };
  const cancelPress = () => {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    revert();
  };
  const scrubProps = {
    onPointerDown: startPress,
    onPointerMove: movePress,
    onPointerUp: endPress,
    onPointerCancel: cancelPress,
  };
  /* 右侧 + / −：一次一个 step，立即写回（点完不必失焦） */
  const bump = (by: number) => {
    const apply: FieldApply = mixed ? (base) => clamp(base + by) : () => clamp(bumpValue(num, by));
    finish(apply);
  };
  const mark = prefix ?? (word ? label : label.slice(0, 1));
  /* Alt 按住时框上留个记号：此刻点一下（不拖）就是回默认值 */
  const altReady = useAltHeld() && (def != null || Boolean(onReset));
  return (
    <Tooltip label={label}>
      <div ref={fieldRef} data-field-alt-reset={altReady ? '' : undefined} className={`${FIELD} ${trailing ? 'pr-[13px]' : ''} ${dragging ? 'ring-[var(--border-strong)]' : ''} ${disabled ? 'opacity-50' : ''}`}>
        {bare ? <span className="w-2 shrink-0" /> : (
          <span
            {...scrubProps}
            aria-hidden
            /* 左键拖拽改值不再需要 Alt（2026-12-23）：前缀就是拖拽把，光标常显四向箭头；点一下仍是聚焦全选 */
            onClick={() => {
              if (clickedAfterDrag.current) { clickedAfterDrag.current = false; return; }
              inputRef.current?.focus();
              inputRef.current?.select();
            }}
            className={`${PREFIX} ${word ? '!w-auto whitespace-nowrap pl-2 pr-1.5' : ''} ${disabled ? '' : 'touch-none cursor-move hover:text-[var(--text)]'}`}
          >
            {mark}
          </span>
        )}
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          data-insp-field
          aria-label={label}
          value={raw}
          disabled={disabled}
          placeholder={mixed ? t('inspector.mixed') : placeholder}
          onPointerDown={(e) => {
            /* 已在编辑中：让文字正常选词、定位光标；按住 Alt 才拖拽改值（清空前也一样） */
            if (document.activeElement === e.currentTarget && !e.altKey) return;
            startPress(e);
          }}
          onPointerMove={movePress}
          onPointerUp={endPress}
          onPointerCancel={cancelPress}
          onChange={(e) => {
            cancelled.current = false;
            setRaw(e.target.value);
            if (composing.current) return;
            const apply = e.target.value.trim() === '' ? null : applyOf(e.target.value);
            /* a change of each (`+20`) shows on each as typed; a value typed for one, as typed */
            if (apply) preview(apply);
          }}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(e) => {
            composing.current = false;
            const apply = e.currentTarget.value.trim() === '' ? null : applyOf(e.currentTarget.value);
            if (apply) preview(apply);
          }}
          /* a double-click puts the parameter back to its untouched value; the blur that follows writes nothing */
          onDoubleClick={(e) => {
            if (!onReset || disabled) return;
            e.preventDefault();
            cancelled.current = true;
            setRaw('');
            onReset();
          }}
          onFocus={(e) => { cancelled.current = false; setFocused(true); e.currentTarget.select(); }}
          onBlur={(event) => {
            setFocused(false);
            if (cancelled.current) { cancelled.current = false; return; }
            commit(event.currentTarget.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancelled.current = true;
              revert();
              requestAnimationFrame(() => inputRef.current?.blur());
            } else if (e.key === 'Tab') {
              /* the next field, not the next button: the blur commits this one */
              e.preventDefault();
              stepFocus(e.currentTarget, e.shiftKey);
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              nudge((e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1));
            }
          }}
          className={`${INPUT} min-w-[56px] pl-0`}
        />
        {unit && raw !== '' && !/[a-z%°×:]$/i.test(raw) ? (
          <span className={`pointer-events-none ${trailing ? 'pr-0.5' : 'pr-[15px]'} text-[11px] text-[var(--text-faint)] @max-[110px]:hidden`}>{unit}</span>
        ) : null}
        {trailing}
        <span className="absolute right-0 top-0 flex h-full w-[13px] flex-col border-l border-[var(--border)] bg-inherit opacity-0 transition-opacity group-hover/field:opacity-100 group-focus-within/field:opacity-100">
          <button
            type="button"
            tabIndex={-1}
            aria-label={`${label} +`}
            disabled={disabled}
            onClick={() => bump(step)}
            className="flex h-1/2 w-full items-center justify-center text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40"
          >
            <Plus size={10} />
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-label={`${label} −`}
            disabled={disabled}
            onClick={() => bump(-step)}
            className="flex h-1/2 w-full items-center justify-center text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40"
          >
            <Minus size={10} />
          </button>
        </span>
      </div>
    </Tooltip>
  );
}

/**
 * A type measure that is not only a number (line height, letter spacing): "Auto", a percentage, px — and for a line
 * height a bare multiple (see lib/type-metrics). Hold Alt and drag its mark sideways (Shift ten times coarser), or step
 * it by ↑↓ (Shift ×10), or by the wheel while it has the focus; typed, the picture follows as it reads; Enter or
 * leaving keeps it, Esc gives up. For several things, what is typed goes to each.
 */
export function MetricField({
  label, prefix, kind, value, placeholder, onPreview, onCommit, onRevert,
}: {
  label: string;
  prefix: React.ReactNode;
  kind: MetricKind;
  value: Metric | undefined | Mixed;
  placeholder?: string;
  /** The value as CSS, shown on the picture only. */
  onPreview: (css: string) => void;
  onCommit: (css: string) => void;
  onRevert: () => void;
}) {
  const t = useT();
  const auto = t('inspector.auto');
  const mixed = value === MIXED;
  const metric = mixed ? undefined : value;
  const shown = showMetric(metric, auto);
  const [raw, setRaw] = React.useState(shown);
  const [focused, setFocused] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const fieldRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const drag = React.useRef<{ x: number; y: number; start: Metric | undefined; moved: boolean } | null>(null);
  /* 同 NumField：拖完补的那一下 click 不选中 */
  const clickedAfterDrag = React.useRef(false);
  const previewed = React.useRef(false);
  const cancelled = React.useRef(false);
  /* 输入法合成中的键入不算，也不每个按键都推预览：同 NumField，见上面的注释 */
  const composing = React.useRef(false);
  const pending = React.useRef<Metric | null>(null);
  const frame = React.useRef(0);
  const dropPreview = () => {
    pending.current = null;
    if (frame.current) { cancelAnimationFrame(frame.current); frame.current = 0; }
  };
  React.useEffect(() => dropPreview, []);
  React.useEffect(() => { if (!focused && !dragging) setRaw(shown); }, [shown, focused, dragging]);
  const preview = (m: Metric) => {
    previewed.current = true;
    pending.current = m;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const next = pending.current;
      pending.current = null;
      if (next) onPreview(metricCss(kind, next));
    });
  };
  const revert = () => {
    dropPreview();
    setRaw(shown);
    if (!previewed.current) return;
    previewed.current = false;
    onRevert();
  };
  const finish = (m: Metric) => {
    setRaw(showMetric(m, auto));
    const wasPreviewed = previewed.current;
    previewed.current = false;
    dropPreview();
    if (mixed || wasPreviewed || metricCss(kind, m) !== (metric ? metricCss(kind, metric) : '')) onCommit(metricCss(kind, m));
  };
  const commit = () => {
    if (composing.current) return;
    if (raw === shown && !previewed.current) return;
    const m = parseMetric(kind, raw, auto);
    if (!m) { revert(); return; }
    finish(m);
  };
  const typedNow = () => parseMetric(kind, raw, auto) ?? metric;
  /* 滚轮同 NumField：只有框获得焦点时才吃滚动并步进，滚完一拍即写回 */
  const wheelTurn = React.useRef((_by: number) => {});
  wheelTurn.current = (by) => finish(stepMetric(kind, typedNow(), by));
  React.useEffect(() => {
    const el = fieldRef.current;
    if (!el) return undefined;
    const onWheel = (e: WheelEvent) => {
      const by = wheelAdjust(inputRef.current === document.activeElement, wheelPixels(e), 1, { shift: e.shiftKey });
      if (by == null) return;
      e.preventDefault();
      wheelTurn.current(by);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  const scrubbed = (d: { start: Metric | undefined }, travel: number, shift: boolean) => {
    const m = stepMetric(kind, d.start, Math.round(travel / 4) * (shift ? 10 : 1));
    setRaw(showMetric(m, auto));
    return m;
  };
  return (
    <Tooltip label={label}>
      <div ref={fieldRef} className={`${FIELD} ${dragging ? 'ring-[var(--border-strong)]' : ''}`}>
        <span
          aria-hidden
          /* 同 NumField：左键按下即拖拽把，四向都算；点一下照旧聚焦全选 */
          className={`${PREFIX} touch-none cursor-move hover:text-[var(--text)]`}
          onClick={() => {
            if (clickedAfterDrag.current) { clickedAfterDrag.current = false; return; }
            inputRef.current?.focus();
            inputRef.current?.select();
          }}
          onPointerDown={(e) => {
            if (e.currentTarget.closest('fieldset:disabled') || !pressDrags(e)) return;
            e.preventDefault();
            drag.current = { x: e.clientX, y: e.clientY, start: typedNow(), moved: false };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const dx = e.clientX - d.x;
            const dy = e.clientY - d.y;
            if (!d.moved && Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
            d.moved = true;
            setDragging(true);
            preview(scrubbed(d, dragTravel(dx, dy), e.shiftKey));
          }}
          onPointerUp={(e) => {
            const d = drag.current;
            drag.current = null;
            setDragging(false);
            if (!d) return;
            if (!d.moved) { inputRef.current?.focus(); inputRef.current?.select(); return; }
            clickedAfterDrag.current = true;
            finish(scrubbed(d, dragTravel(e.clientX - d.x, e.clientY - d.y), e.shiftKey));
          }}
          onPointerCancel={() => { drag.current = null; setDragging(false); revert(); }}
        >
          {prefix}
        </span>
        <input
          ref={inputRef}
          type="text"
          data-insp-field
          aria-label={label}
          value={raw}
          placeholder={mixed ? t('inspector.mixed') : placeholder}
          onChange={(e) => {
            cancelled.current = false;
            setRaw(e.target.value);
            if (composing.current) return;
            const m = parseMetric(kind, e.target.value, auto);
            if (m) preview(m);
          }}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(e) => {
            composing.current = false;
            const m = parseMetric(kind, e.currentTarget.value, auto);
            if (m) preview(m);
          }}
          onFocus={(e) => { cancelled.current = false; setFocused(true); e.currentTarget.select(); }}
          onBlur={() => {
            setFocused(false);
            if (cancelled.current) { cancelled.current = false; return; }
            commit();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancelled.current = true;
              revert();
              requestAnimationFrame(() => inputRef.current?.blur());
            } else if (e.key === 'Tab') {
              e.preventDefault();
              stepFocus(e.currentTarget, e.shiftKey);
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const m = stepMetric(kind, typedNow(), (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1));
              setRaw(showMetric(m, auto));
              preview(m);
            }
          }}
          className={`${INPUT} pl-0`}
        />
      </div>
    </Tooltip>
  );
}

/* ───────────────────────────── slider ───────────────────────────── */

/**
 * A value judged by eye: its name, a slider and the number. A slider whose neutral value is in its middle (brightness,
 * hue) is filled from the middle out and marked there. Dragged, the picture follows; let go, it is written; a
 * double-click puts it back to neutral. The number beside it takes everything a number field takes.
 */
export function SliderField({
  label, value, min, max, neutral: neutralGiven, step = 1, unit, fieldMin, fieldMax, fieldWidth = 56, onPreview, onCommit, onRevert, disabled, placeholder,
}: {
  label: string;
  value: number | undefined | Mixed;
  /** The slider's range; the number may go further (`fieldMin` / `fieldMax`). */
  min: number;
  max: number;
  /** As is: where a double-click puts it, and where its fill starts. Named, it is also what Alt + a press in the number puts back. */
  neutral?: number;
  step?: number;
  unit?: string;
  fieldMin?: number;
  fieldMax?: number;
  /** The number's width in px, for values longer than a percentage (`-14.4 dB`). */
  fieldWidth?: number;
  onPreview?: (n: number, apply: FieldApply) => void;
  onCommit: (n: number, apply: FieldApply) => void;
  onRevert?: () => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const mixed = value === MIXED;
  /* a named neutral doubles as the number's default (Alt + a press); an unnamed one is just the low end of the fill */
  const neutral = neutralGiven ?? min;
  const num = typeof value === 'number' ? value : undefined;
  const [slide, setSlide] = React.useState<number | null>(null);
  const shown = Math.min(max, Math.max(min, slide ?? num ?? neutral));
  /* arrow keys: a write per press would be a write, a repaint and an undo step each; write 400 ms after the last */
  const keyTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const settle = (n: number | null) => {
    if (keyTimer.current) { clearTimeout(keyTimer.current); keyTimer.current = null; }
    if (n != null && (n !== num || mixed)) onCommit(n, () => n);
    setSlide(null);
  };
  React.useEffect(() => () => { if (keyTimer.current) clearTimeout(keyTimer.current); }, []);
  const pct = (n: number) => ((n - min) / (max - min || 1)) * 100;
  const from = Math.min(pct(neutral), pct(shown));
  const to = Math.max(pct(neutral), pct(shown));
  const centred = neutral > min && neutral < max;
  return (
    <div className={`grid items-center gap-2 ${disabled ? 'opacity-50' : ''}`} style={{ gridTemplateColumns: `64px minmax(0,1fr) ${fieldWidth}px` }}>
      <span className="truncate text-[11px] text-[var(--text-muted)]" title={label}>{label}</span>
      <div className="relative flex h-[26px] items-center">
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[var(--border-strong)]">
          {mixed && slide == null ? null : (
            <div className="absolute inset-y-0 rounded-full bg-[var(--text-muted)]" style={{ left: `${from}%`, width: `${to - from}%` }} />
          )}
          {centred ? <div className="absolute -top-[3px] h-[9px] w-px bg-[var(--text-faint)]" style={{ left: `${pct(neutral)}%` }} /> : null}
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={shown}
          disabled={disabled}
          aria-label={label}
          onChange={(e) => {
            const n = Number(e.target.value);
            setSlide(n);
            onPreview?.(n, () => n);
          }}
          onPointerUp={() => settle(slide)}
          onKeyUp={() => {
            if (keyTimer.current) clearTimeout(keyTimer.current);
            const n = slide;
            keyTimer.current = setTimeout(() => settle(n), 400);
          }}
          onBlur={() => { if (keyTimer.current) settle(slide); }}
          onDoubleClick={(event) => { if (event.currentTarget.matches(':disabled')) return; setSlide(null); onCommit(neutral, () => neutral); }}
          className={`relative h-[26px] w-full cursor-pointer appearance-none bg-transparent
            [&::-webkit-slider-runnable-track]:h-[3px] [&::-webkit-slider-runnable-track]:bg-transparent
            [&::-webkit-slider-thumb]:-mt-[4.5px] [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[var(--bg-panel)] [&::-webkit-slider-thumb]:shadow-[0_0_0_1px_var(--border-strong),0_1px_3px_rgba(0,0,0,0.25)]
            [&::-moz-range-track]:h-[3px] [&::-moz-range-track]:bg-transparent
            [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[var(--bg-panel)] [&::-moz-range-thumb]:shadow-[0_0_0_1px_var(--border-strong),0_1px_3px_rgba(0,0,0,0.25)]`}
        />
      </div>
      <NumField
        bare
        label={label}
        value={slide ?? value}
        unit={unit}
        step={step}
        min={fieldMin ?? min}
        max={fieldMax ?? max}
        disabled={disabled}
        {...(neutralGiven != null ? { def: neutralGiven } : {})}
        {...(placeholder ? { placeholder } : {})}
        onCommit={onCommit}
        {...(onPreview ? { onPreview } : {})}
        {...(onRevert ? { onRevert } : {})}
      />
    </div>
  );
}

/* ───────────────────────────── choices ───────────────────────────── */

export function Segmented({
  label, value, options, onChange, small,
}: {
  label: string;
  /** MIXED, or a value none of the options has: none is on. */
  value: string | Mixed;
  options: { value: string; label: React.ReactNode; title?: string }[];
  onChange: (next: string) => void;
  small?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex h-[26px] w-full items-center gap-0.5 rounded-[6px] bg-[var(--bg-field)] p-px">
      {options.map((opt) => {
        const on = opt.value === value;
        const button = (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={opt.title}
            onClick={() => { if (!on) onChange(opt.value); }}
            className={`flex h-6 min-w-0 flex-1 items-center justify-center truncate rounded-[6px] px-1 font-medium transition ${small ? 'text-[11px]' : 'text-[11px]'} ${
              on
                ? 'bg-[var(--bg-picked)] font-semibold text-[var(--accent)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            {opt.label}
          </button>
        );
        return opt.title ? <Tooltip key={opt.value} label={opt.title}>{button}</Tooltip> : button;
      })}
    </div>
  );
}

/** A menu of named choices, as a field. */
export function SelectField({
  label, value, options, onCommit, onPreview, onRevert, prefix, disabled = false,
}: {
  label: string;
  value: string | Mixed;
  options: { value: string; label: string }[];
  onCommit: (next: string) => void;
  /** Show a choice on the picture while it is hovered in the menu; `onRevert` takes it back. */
  onPreview?: (next: string) => void;
  onRevert?: () => void;
  /** A word before the menu (Blend), as the other fields have their mark. */
  prefix?: string;
  disabled?: boolean;
}) {
  const t = useT();
  const current = value === MIXED ? '' : value;
  /* several things with different values, or a value the list does not have: shown first, as it is */
  const extra = options.some((opt) => opt.value === current) ? [] : [{ value: current, label: value === MIXED ? t('inspector.mixed') : current === '' ? '—' : current }];
  return (
    <Tooltip label={label}>
      <div className="flex min-w-0 flex-1">
        {/* Studio's own menu, not the browser's list: that one is drawn by the system, light in a dark Studio */}
        <MenuSelect
          label={label}
          prefix={prefix}
          disabled={disabled}
          value={current}
          groups={[{ choices: [...extra, ...options] }]}
          /* MenuSelect picks only a choice other than the one when it opened; while one is shown, `current` is that one */
          onPick={(next) => { if (next !== '' && (onPreview || next !== current)) onCommit(next); }}
          {...(onPreview ? { onPreview: (next: string) => { if (next !== '') onPreview(next); }, ...(onRevert ? { onRevert } : {}) } : {})}
        />
      </div>
    </Tooltip>
  );
}

/* ───────────────────────────── color ───────────────────────────── */

let colorCanvas: HTMLCanvasElement | undefined;
function cssColorHex(value: string): string | null {
  if (typeof CSS === 'undefined' || typeof document === 'undefined' || !CSS.supports('color', value)) return null;
  colorCanvas ??= document.createElement('canvas');
  colorCanvas.width = colorCanvas.height = 1;
  const context = colorCanvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
  const channel = (number: number | undefined) => (number ?? 0).toString(16).padStart(2, '0');
  return `#${channel(red)}${channel(green)}${channel(blue)}${alpha === 255 ? '' : channel(alpha)}`;
}

/**
 * A color: swatch + hex (with its opacity after it when it has one). The swatch opens our own picker (ColorPicker);
 * the hex can be typed too (`#` optional). Gradients, `url()` and the like show as written, with a checkerboard
 * swatch — that is not one color, and the picker cannot make it.
 */
export function ColorField({
  label, value, onCommit, onPreview, validate, disabled = false,
}: {
  label: string;
  value: string | Mixed;
  onCommit: (next: string) => void;
  /** While picking (the picker dragged): the picture only, nothing written. */
  onPreview?: (next: string) => void;
  validate?: (value: string) => boolean;
  disabled?: boolean;
}) {
  const t = useT();
  const mixed = value === MIXED;
  const own = mixed ? '' : value;
  const hexOf = (v: string) => (/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v) ? v : /^#[0-9a-fA-F]{3,4}$/.test(v)
    ? `#${v.slice(1).split('').map((c) => c + c).join('')}` : null);
  /* the hex without its alpha: the opacity shows after it, in % */
  const shownOf = (v: string) => (hexOf(v) ? hexOf(v)!.slice(1, 7).toUpperCase() : v);
  const alphaOf = (v: string) => { const h = hexOf(v); return h && h.length === 9 ? Math.round((parseInt(h.slice(7), 16) / 255) * 100) : null; };
  const [raw, setRaw] = React.useState(shownOf(own));
  const [live, setLive] = React.useState<string | null>(null);
  const [picking, setPicking] = React.useState(false);
  const cancelled = React.useRef(false);
  React.useEffect(() => { setRaw(shownOf(own)); setLive(null); }, [own]);
  React.useEffect(() => {
    if (!disabled) return;
    setPicking(false);
    setLive(null);
  }, [disabled]);
  const commit = () => {
    if (disabled) return;
    if (cancelled.current) { cancelled.current = false; return; }
    const typed = raw.trim();
    /* 3/4/6/8 hex digits; anything else is up to the browser: `red`, `rgb()` are taken, `zzz` reverts */
    let next = /^[0-9a-fA-F]{3,4}$|^[0-9a-fA-F]{6}$|^[0-9a-fA-F]{8}$/.test(typed) ? `#${typed.toLowerCase()}` : typed;
    /* typed six digits over a color with alpha: the alpha stays */
    const alpha = hexOf(own)?.slice(7) ?? '';
    if (/^#[0-9a-f]{6}$/.test(next) && alpha) next += alpha.toLowerCase();
    const valid = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' ? CSS.supports('color', next) : true;
    if (!next || !valid || (validate && !validate(next)) || next === own) {
      setRaw(shownOf(own));
      return;
    }
    onCommit(next);
  };
  const pickerColor = cssColorHex(live ?? own);
  const alpha = alphaOf(live ?? own);
  return (
    <Tooltip label={label}>
      <div className={FIELD}>
        <Popover
          open={!disabled && picking}
          onOpenChange={(open) => { if (disabled) return; setPicking(open); if (!open) setLive(null); }}
          placement="auto"
          align="end"
          trigger={(
            <button type="button" aria-label={label} disabled={disabled} className="flex h-[26px] w-[24px] shrink-0 cursor-pointer items-center justify-center disabled:cursor-not-allowed disabled:opacity-40">
              <span
                className="block h-3.5 w-3.5 rounded-[6px] shadow-[inset_0_0_0_1px_rgba(0,0,0,.12)]"
                style={pickerColor
                  ? { background: `linear-gradient(${pickerColor}, ${pickerColor}), repeating-conic-gradient(#d5d5d5 0 25%, #fff 0 50%) 0 0 / 6px 6px` }
                  : { backgroundImage: 'repeating-conic-gradient(#d5d5d5 0 25%, #fff 0 50%)', backgroundSize: '6px 6px' }}
              />
            </button>
          )}
        >
          <ColorPicker
            label={label}
            value={pickerColor ?? '#ffffff'}
            onPreview={(next) => { if (disabled) return; setLive(next); setRaw(shownOf(next)); onPreview?.(next); }}
            /* Preview updates the caller's draft, so `own` is already the dragged color; ColorPicker owns no-op suppression. */
            onCommit={(next) => {
              setLive(null);
              if (!disabled) onCommit(next);
            }}
            onClose={() => { setPicking(false); setLive(null); }}
          />
        </Popover>
        <input
          type="text"
          aria-label={label}
          value={raw}
          disabled={disabled}
          placeholder={mixed ? t('inspector.mixed') : undefined}
          onChange={(e) => { cancelled.current = false; setRaw(e.target.value.replace(/^#/, '')); }}
          onFocus={() => { cancelled.current = false; }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            } else if (e.key === 'Escape') {
              cancelled.current = true;
              setRaw(shownOf(own));
            }
          }}
          className={`${INPUT} font-mono text-[11px] uppercase disabled:cursor-not-allowed disabled:opacity-40`}
        />
        {alpha != null ? <span className="pointer-events-none pr-2 text-[11px] tabular-nums text-[var(--text-muted)]">{alpha}%</span> : null}
      </div>
    </Tooltip>
  );
}

/* ───────────────────────────── time ───────────────────────────── */

const TIME_KEY = 'openfilm.inspector.time';
type TimeUnit = 'timecode' | 'seconds';
const timeListeners = new Set<() => void>();

function readTimeUnit(): TimeUnit {
  try { return localStorage.getItem(TIME_KEY) === 'seconds' ? 'seconds' : 'timecode'; } catch { return 'timecode'; }
}

/** How times show in the inspector: a timecode (as the player shows it) or seconds; one choice for every field. */
export function useTimeUnit(): [TimeUnit, (next: TimeUnit) => void] {
  const unit = React.useSyncExternalStore(
    (fn) => { timeListeners.add(fn); return () => { timeListeners.delete(fn); }; },
    readTimeUnit,
    () => 'timecode' as const,
  );
  return [unit, (next) => {
    try { localStorage.setItem(TIME_KEY, next); } catch { /* this session only */ }
    for (const fn of timeListeners) fn();
  }];
}

/* ───────────────────────────── glyphs ───────────────────────────── */

/* Little marks that lucide does not have: opacity (half-filled square), radius, angle, type sizes. */
export function OpacityGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden>
      <rect x="0.75" y="0.75" width="9.5" height="9.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M1.5 9.5L9.5 1.5V8.25A1.25 1.25 0 0 1 8.25 9.5Z" fill="currentColor" />
    </svg>
  );
}

export function RadiusGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden>
      <path d="M1 10V5a4 4 0 0 1 4-4h5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function RotateGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden>
      <path d="M1.5 9.5h8M1.5 9.5L7.5 2" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M5.2 9.5a3.8 3.8 0 0 0-1.1-2.7" fill="none" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  );
}

export function FontSizeGlyph() {
  return (
    <svg width="12" height="11" viewBox="0 0 12 11" aria-hidden>
      <path d="M1 3V1.5h6V3M4 1.5v8M2.8 9.5h2.4" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
      <path d="M8 6V5h3.5v1M9.75 5v4.5M9 9.5h1.5" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
    </svg>
  );
}

export function LineHeightGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden>
      <path d="M1 1h9M1 10h9M3.5 8L5.5 3l2 5M4.2 6.5h2.6" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function LetterSpacingGlyph() {
  return (
    <svg width="12" height="11" viewBox="0 0 12 11" aria-hidden>
      <path d="M1 1v9M11 1v9M4 8l2-5.5L8 8M4.7 6.3h2.6" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** One edge of a box, darker (crop and fade sides): `side` is the edge drawn. */
export function EdgeGlyph({ side }: { side: 'top' | 'right' | 'bottom' | 'left' }) {
  const edge = { top: 'M1.5 1.5h8', right: 'M9.5 1.5v8', bottom: 'M1.5 9.5h8', left: 'M1.5 1.5v8' }[side];
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden>
      <rect x="1.5" y="1.5" width="8" height="8" rx="1" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.4" />
      <path d={edge} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
