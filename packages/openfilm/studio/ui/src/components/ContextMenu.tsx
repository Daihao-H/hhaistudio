/**
 * Context menu: a menu that pops up at the pointer.
 *
 * A few things that are not obvious but required:
 *   · **Portal to body.** An ancestor of the menu has `overflow: hidden` (the timeline's track
 *     area must clip whatever scrolls out of view); left in place, the menu would be half cut off.
 *   · **Flip to avoid the edge.** Pressed near the bottom-right corner of the screen, a menu
 *     growing toward the bottom right would be half off screen, and that corner is exactly
 *     where the timeline gets right-clicked most (the blocks at the end). Position after
 *     measuring the real size instead of guessing.
 *   · **Keyboard works.** Up/Down arrows, Home/End for the ends, Enter to run, Esc to close (only the menu: an Esc
 *     meant for it must not also close the dialog it was opened in). Right (or Enter) on an item with a submenu
 *     opens it and moves focus into it; Left or Esc closes it and comes back.
 *     The context menu is the only entry point for several things on the timeline; if it only
 *     worked with a mouse, those actions would not exist for keyboard users.
 *   · **Disabled items stay in place** and can say why (`hint`). If they vanished, the same
 *     spot would be "Delete" this time and "Duplicate" the next, and muscle memory could not keep up.
 *   · **Submenus** open as separate panels so they do not stretch the parent's width. Every level
 *     is portaled and positioned independently, and clicking inside any panel is not "outside".
 */
import * as React from 'react';
import { createPortal } from 'react-dom';

import { MENU_EDGE, menuPosition, menuStep } from '@/lib/menu-position';
import { tidySeparators } from '@/lib/menu-separators';

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  /** Destructive action (delete). Red text. */
  danger?: boolean;
  disabled?: boolean;
  /** Why it cannot be clicked. A grayed-out item must give a reason, otherwise users just keep clicking it. */
  hint?: string;
  /** A line under the label, in smaller type: what happens, or where to undo it (Hide row: where it comes back). */
  note?: string;
  /** Shortcut, drawn on the right. */
  shortcut?: string;
  /** Currently selected (the check mark in a sort list). `false` still reserves the space, to line up with checked items. */
  checked?: boolean;
  /** An item with a submenu does not run anything itself; it only opens the next panel. */
  submenu?: readonly ContextMenuEntry[];
  /**
   * Open the submenu even when every entry in it is disabled, so its grayed rows can say why the action is not there
   * (Time remap on a still or a locked clip). Off by default: a submenu with nothing to run stays shut.
   */
  openWhenAllDisabled?: boolean;
  onSelect?: () => void;
}

export interface ContextMenuSeparator {
  id: string;
  separator: true;
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuSeparator;

function isItem(e: ContextMenuEntry): e is ContextMenuItem {
  return !('separator' in e);
}

function canOpenSubmenu(item: ContextMenuItem): boolean {
  if (item.disabled) return false;
  if (item.openWhenAllDisabled) return !!item.submenu?.length;
  return !!item.submenu?.some((entry) => isItem(entry) && !entry.disabled);
}

/** Keep the established root ids; deeper panels need a depth qualifier because item ids may repeat. */
function itemId(depth: number, id: string): string {
  return depth === 0 ? `ctxmenu-${id}` : depth === 1 ? `ctxmenu-sub-${id}` : `ctxmenu-sub-${depth}-${id}`;
}

interface MenuNavigation {
  /** For each open panel, the usable-item index in its parent that opened it. */
  path: number[];
  /** Keyboard/hover item in each panel; -1 means no current item. */
  active: number[];
  /** The panel that currently owns the keyboard. Hover can open a panel without moving focus. */
  focusDepth: number;
}

interface MenuPanelProps {
  depth: number;
  items: readonly ContextMenuEntry[];
  dense: boolean;
  nav: MenuNavigation;
  anchorId?: string;
  x?: number;
  y?: number;
  align?: 'start' | 'end';
  flipTo?: number;
  registerPanel: (depth: number, el: HTMLDivElement | null) => void;
  onHover: (depth: number, index: number, open: boolean) => void;
  onStep: (depth: number, index: number, open: boolean) => void;
  onOpen: (depth: number, index: number) => void;
  onBack: (depth: number) => void;
  onRun: (item: ContextMenuItem) => void;
}

function MenuPanel({
  depth,
  items,
  dense,
  nav,
  anchorId,
  x,
  y,
  align,
  flipTo,
  registerPanel,
  onHover,
  onStep,
  onOpen,
  onBack,
  onRun,
}: MenuPanelProps) {
  const entries = React.useMemo(() => tidySeparators(items), [items]);
  const usable = React.useMemo(
    () => entries.filter((entry): entry is ContextMenuItem => isItem(entry) && !entry.disabled),
    [entries],
  );
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = React.useState<{ left: number; top: number } | null>(null);
  const active = nav.active[depth] ?? -1;
  const openIndex = nav.path[depth];
  const openItem = openIndex === undefined ? undefined : usable[openIndex];
  const submenu = openItem && canOpenSubmenu(openItem) ? openItem.submenu : undefined;
  const focused = nav.focusDepth === depth;
  const isRoot = depth === 0;
  /* Submenus have always used the roomier rows, including when the root was opened dense. */
  const tight = dense && isRoot;

  /* Measure after layout, then flip and clamp. A submenu hangs off its own parent row, not off
     the pointer or the previous panel, so each depth can independently choose the other side. */
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    if (isRoot) {
      const at = menuPosition({
        at: { x: x ?? 0, y: y ?? 0 },
        size: { width, height },
        viewport,
        align,
        flipTo,
      });
      setPos({ left: at.left, top: at.top });
      return;
    }
    const anchor = anchorId ? document.getElementById(anchorId) : null;
    const rect = anchor?.getBoundingClientRect();
    if (!rect) {
      setPos(null);
      return;
    }
    const gap = 4;
    /* Prefer the row's right side. Flipping must put the panel beyond the row's left side,
       not merely subtract the width from the preferred coordinate (which would overlap it). */
    let left = rect.right + gap;
    if (left + width > viewport.width - MENU_EDGE) left = rect.left - width - gap;
    let top = rect.top;
    if (top + height > viewport.height - MENU_EDGE && rect.bottom + gap > viewport.height - rect.top) {
      top = rect.bottom + gap - height;
    }
    setPos({
      left: Math.max(MENU_EDGE, Math.min(left, viewport.width - width - MENU_EDGE)),
      top: Math.max(MENU_EDGE, Math.min(top, viewport.height - height - MENU_EDGE)),
    });
  }, [anchorId, align, entries, flipTo, isRoot, x, y]);

  /* A hidden panel cannot take focus. Wait until measurement has made it visible, and only pull
     focus into the layer that owns the keyboard (mouse-hover may open a deeper layer without it). */
  React.useLayoutEffect(() => {
    if (focused && pos) ref.current?.focus({ preventScroll: true });
  }, [focused, pos]);

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'ArrowRight', 'ArrowLeft', 'Enter', ' '].includes(e.key)) return;
    /* Panels are nested React components even though their DOM nodes are siblings in body. Do not
       let a child's key run the same navigation again in each ancestor. */
    e.stopPropagation();
    if (!usable.length) {
      e.preventDefault();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = menuStep(active, e.key === 'ArrowDown' ? 1 : -1, usable.length);
      const item = usable[next];
      onStep(depth, next, !!item && canOpenSubmenu(item));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      onStep(depth, e.key === 'Home' ? 0 : usable.length - 1, false);
    } else if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') {
      const item = usable[active];
      if (!item) return;
      e.preventDefault();
      if (item.submenu) {
        if (canOpenSubmenu(item)) onOpen(depth, active);
      } else {
        onRun(item);
      }
    } else if (e.key === 'ArrowLeft' && depth > 0) {
      e.preventDefault();
      onBack(depth);
    }
  };

  const activeId = active >= 0 && usable[active] ? itemId(depth, usable[active]!.id) : undefined;
  const panel = tight
    ? 'min-w-[136px] rounded-lg py-[3px]'
    : isRoot
      ? 'min-w-[184px] rounded-xl py-1'
      : 'min-w-[168px] rounded-xl py-1';
  const row = tight
    ? 'gap-2 px-2.5 py-[5px] text-[12px]'
    : isRoot
      ? 'gap-2.5 px-3 py-[7px] text-[13px]'
      : 'gap-2.5 px-3 py-[7px] text-[13px]';

  return (
    <>
      <div
        ref={(el) => {
          ref.current = el;
          registerPanel(depth, el);
        }}
        role="menu"
        tabIndex={-1}
        aria-orientation="vertical"
        {...(activeId ? { 'aria-activedescendant': activeId } : {})}
        onKeyDown={onKeyDown}
        /* A portal's synthetic events still travel through its React owner. A menu click is its
           own business, not a click on the timeline card or dialog underneath. */
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        /* above every dialog it can be opened in (the Projects window is z-10050); taller than the window, it scrolls */
        className={`fixed ${isRoot ? 'z-[10060]' : 'z-[10061]'} overflow-y-auto overflow-x-hidden border border-[var(--border)] bg-[var(--bg-raised)] shadow-[var(--shadow-lg)] outline-none ${panel}`}
        style={{
          left: pos?.left ?? (isRoot ? x : 0),
          top: pos?.top ?? (isRoot ? y : 0),
          maxHeight: `calc(100vh - ${2 * MENU_EDGE}px)`,
          /* Hidden until measured: the first frame would be painted at the un-adjusted position, and it would be seen flashing off screen. */
          visibility: pos ? 'visible' : 'hidden',
          animation: isRoot && pos ? 'openfilm-rise 0.12s ease-out both' : undefined,
        }}
      >
        {entries.map((entry, entryIndex) => {
          if (!isItem(entry)) {
            return <div key={`${entry.id}-${entryIndex}`} className={`h-px bg-[var(--border)] ${tight ? 'my-[3px]' : 'my-1'}`} />;
          }
          const idx = usable.indexOf(entry);
          const hasCheck = entry.checked !== undefined;
          const open = !!entry.submenu && openItem?.id === entry.id;
          return (
            <button
              key={`${entry.id}-${entryIndex}`}
              id={itemId(depth, entry.id)}
              type="button"
              role="menuitem"
              disabled={entry.disabled}
              title={entry.disabled ? entry.hint : undefined}
              aria-disabled={entry.disabled}
              aria-haspopup={entry.submenu ? 'menu' : undefined}
              aria-expanded={entry.submenu ? open : undefined}
              /* Moving the mouse over an item moves the keyboard position there too: if the two
                 pointers drifted apart, Enter would run a different item (the eye sees this one
                 lit while the keyboard sits elsewhere). Hovering back into a parent also drops
                 every panel below it. */
              onPointerEnter={() => onHover(depth, idx, canOpenSubmenu(entry))}
              onClick={() => {
                if (entry.submenu) {
                  if (canOpenSubmenu(entry)) onHover(depth, idx, true);
                } else {
                  onRun(entry);
                }
              }}
              className={`flex w-full items-center text-left transition ${row} ${
                entry.disabled
                  ? 'cursor-default text-[var(--text-faint)]'
                  : entry.danger
                    ? 'text-[var(--err)]'
                    : 'text-[var(--text)]'
              } ${idx >= 0 && idx === active && !entry.disabled ? 'bg-[var(--bg-hover)]' : ''}`}
            >
              {hasCheck ? (
                <span
                  className={`flex shrink-0 justify-center text-[var(--brand-wind-mid)] ${
                    tight ? 'w-[11px] text-[11px]' : 'w-[14px] text-[12px]'
                  }`}
                  aria-hidden
                >
                  {entry.checked ? '✓' : ''}
                </span>
              ) : entry.icon ? (
                <span className={`flex shrink-0 justify-center ${tight ? 'w-[13px]' : 'w-[15px]'}`}>
                  {entry.icon}
                </span>
              ) : null}
              {entry.note ? (
                <span className="flex min-w-0 max-w-[260px] flex-1 flex-col">
                  <span className="truncate">{entry.label}</span>
                  <span className="mt-0.5 whitespace-normal text-[11.5px] leading-snug text-[var(--text-faint)]">{entry.note}</span>
                </span>
              ) : (
                <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              )}
              {entry.shortcut ? (
                <span className="shrink-0 text-[11px] text-[var(--text-faint)]">{entry.shortcut}</span>
              ) : null}
              {entry.submenu ? (
                <span className="shrink-0 text-[12px] text-[var(--text-faint)]" aria-hidden>›</span>
              ) : null}
            </button>
          );
        })}
      </div>
      {openItem && submenu ? (
        <MenuPanel
          depth={depth + 1}
          items={submenu}
          dense={dense}
          nav={nav}
          anchorId={openItem ? itemId(depth, openItem.id) : undefined}
          registerPanel={registerPanel}
          onHover={onHover}
          onStep={onStep}
          onOpen={onOpen}
          onBack={onBack}
          onRun={onRun}
        />
      ) : null}
    </>
  );
}

export function ContextMenu({
  x,
  y,
  items,
  onClose,
  dense = false,
  align = 'start',
  flipTo,
  trigger,
}: {
  /** Where it opens: the pointer, or the corner of the button it hangs from. */
  x: number;
  y: number;
  items: readonly ContextMenuEntry[];
  onClose: () => void;
  /**
   * One step tighter.
   *
   * A context menu answers "what can I do with this big area", with many items and long
   * labels, so roomy spacing is right. The toolbar buttons instead open a short single-choice
   * list (sort order, filter by type); at the same size, three or four short words would pop
   * up something several times larger than the button itself, which looks like a misclick.
   */
  dense?: boolean;
  /** 'end': its right edge at `x` (a "⋯" at the right of a card); see menuPosition. */
  align?: 'start' | 'end';
  /** Opened from a button: when it does not fit below, it flips to end here (the button's top). See menuPosition. */
  flipTo?: number;
  /** The button that opened it: a press on it is not an outside click (the button toggles the menu itself). */
  trigger?: React.RefObject<HTMLElement | null>;
}) {
  const [nav, setNav] = React.useState<MenuNavigation>({ path: [], active: [-1], focusDepth: 0 });
  const navRef = React.useRef(nav);
  navRef.current = nav;
  const panels = React.useRef(new Map<number, HTMLDivElement>());
  const closed = React.useRef(false);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  const closeMenu = React.useCallback((): void => {
    if (closed.current) return;
    closed.current = true;
    onCloseRef.current();
  }, []);

  const registerPanel = React.useCallback((depth: number, el: HTMLDivElement | null): void => {
    if (el) panels.current.set(depth, el);
    else panels.current.delete(depth);
  }, []);

  const onHover = React.useCallback((depth: number, index: number, open: boolean): void => {
    setNav((prev) => {
      const path = prev.path.slice(0, depth);
      const active = prev.active.slice(0, depth + 1);
      active[depth] = index;
      if (open) {
        path[depth] = index;
        active[depth + 1] = -1;
      }
      return {
        path,
        active,
        focusDepth: prev.focusDepth > depth ? depth : prev.focusDepth,
      };
    });
  }, []);

  const onStep = React.useCallback((depth: number, index: number, open: boolean): void => {
    setNav((prev) => {
      const path = prev.path.slice(0, depth);
      const active = prev.active.slice(0, depth + 1);
      active[depth] = index;
      if (open) {
        path[depth] = index;
        active[depth + 1] = -1;
      }
      return { path, active, focusDepth: depth };
    });
  }, []);

  const onOpen = React.useCallback((depth: number, index: number): void => {
    setNav((prev) => {
      const path = prev.path.slice(0, depth + 1);
      const active = prev.active.slice(0, depth + 2);
      path[depth] = index;
      active[depth] = index;
      active[depth + 1] = 0;
      return { path, active, focusDepth: depth + 1 };
    });
  }, []);

  const onBack = React.useCallback((depth: number): void => {
    if (depth <= 0) return;
    setNav((prev) => ({
      ...prev,
      path: prev.path.slice(0, depth - 1),
      focusDepth: depth - 1,
    }));
  }, []);

  const onRun = React.useCallback((item: ContextMenuItem): void => {
    if (closed.current || item.disabled || item.submenu) return;
    closeMenu();
    item.onSelect?.();
  }, [closeMenu]);

  /* Read navigation and onClose through refs, so these listeners stay put for the menu's life.
     In particular, another window listener ahead of them can re-render the owner mid-press;
     swapping a listener during that event would miss the press that should close the menu. */
  React.useEffect(() => {
    const close = (e: Event): void => {
      /* A press or scroll inside any panel is not outside. The panels are pinned to viewport
         coordinates, so a scroll underneath means the menu no longer points at its target. */
      const node = e.target;
      if ((e.type === 'pointerdown' || e.type === 'scroll') && node instanceof Node
        && [...panels.current.values()].some((panel) => panel.contains(node))) return;
      if (e.type === 'pointerdown' && node instanceof Node && trigger?.current?.contains(node)) return;
      closeMenu();
    };
    const onEsc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      const depth = navRef.current.path.length;
      if (depth) onBack(depth);
      else closeMenu();
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onEsc, true);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', onEsc, true);
    };
  }, [closeMenu, onBack, trigger]);

  if (typeof document === 'undefined') return null;

  /* Focus stays on each panel container (the arrow keys belong to it), so "which item is current"
     must be announced separately; otherwise a screen reader would just announce a menu without
     saying which entry it is on. */
  return createPortal(
    <MenuPanel
      depth={0}
      items={items}
      dense={dense}
      nav={nav}
      x={x}
      y={y}
      align={align}
      flipTo={flipTo}
      registerPanel={registerPanel}
      onHover={onHover}
      onStep={onStep}
      onOpen={onOpen}
      onBack={onBack}
      onRun={onRun}
    />,
    document.body,
  );
}
