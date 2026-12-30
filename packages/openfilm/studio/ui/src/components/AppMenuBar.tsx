/**
 * The app's menu bar, at the left of the title bar: 文件 · 视图 · 工具 · 帮助, over actions the app already has
 * (the same handlers its buttons and the command palette call — this is a second way in, never a second behaviour).
 *
 * A group opens on click; once one is open the pointer moves between the groups, as a menu bar does. Each panel is a
 * Popover like every other menu here (outside click and Esc close it, portaled to the body so no pane clips it), and
 * the keyboard is the bar's own: ↓/↑ open a group on its first/last item, ←/→ move between groups, Home/End go to
 * the ends, Esc closes and hands focus back to the group, Tab leaves.
 *
 * The `shortcut` on an item is what it says, not a binding: the keys are bound where the editor already binds them
 * (lib/keymap for the timeline's own, a listener in ProjectView for 保存) — the bar only shows them.
 */
import React from 'react';
import { Check } from 'lucide-react';
import { menuStep } from '@/lib/menu-position';
import { Popover } from './Popover';
import styles from './AppMenuBar.module.css';

export type MenuBarItem = {
  id: string;
  label: string;
  /** the key that runs the same action, shown at the item's right */
  shortcut?: string;
  disabled?: boolean;
  /**
   * For a switch or a choice (a theme, a panel's shown/hidden, snapping): the panel draws a tick when it is on, and
   * the row is a radio, so what the app is set to is readable without opening Settings.
   */
  checked?: boolean;
  run?: () => void;
};
export type MenuBarEntry =
  | MenuBarItem
  | { separator: true; id: string }
  | { heading: string; id: string };
export type MenuBarGroup = { id: string; label: string; items: readonly MenuBarEntry[] };

const isItem = (entry: MenuBarEntry): entry is MenuBarItem => !('separator' in entry) && !('heading' in entry);

export function AppMenuBar({ groups, layer = 10060 }: { groups: readonly MenuBarGroup[]; layer?: number }) {
  const [open, setOpen] = React.useState<string | null>(null);
  const triggers = React.useRef(new Map<string, HTMLButtonElement | null>());
  const panels = React.useRef(new Map<string, HTMLDivElement | null>());

  const triggerOf = (id: string) => triggers.current.get(id) ?? null;
  const rowsOf = (id: string) => Array.from(panels.current.get(id)?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"]), [role="menuitemradio"]:not([aria-disabled="true"])') ?? []);
  const focusRow = (id: string, index: number) => {
    const rows = rowsOf(id);
    if (!rows.length) return;
    rows[Math.max(0, Math.min(index, rows.length - 1))]?.focus({ preventScroll: true });
  };
  /* open on the first item, or on the last one when the bar was reached with ↑ */
  const openAt = (id: string, last = false) => {
    setOpen(id);
    requestAnimationFrame(() => focusRow(id, last ? rowsOf(id).length - 1 : 0));
  };
  const close = (restore = false) => {
    const was = open;
    setOpen(null);
    if (restore && was) requestAnimationFrame(() => triggerOf(was)?.focus({ preventScroll: true }));
  };
  /* ←/→ from an open group: the next one opens on its first item, like a menu bar's */
  const stepGroup = (from: string, delta: number) => {
    const at = groups.findIndex((group) => group.id === from);
    if (at < 0 || !groups.length) return;
    openAt(groups[(at + delta + groups.length) % groups.length]!.id);
  };

  const panelKeyDown = (group: MenuBarGroup) => (event: React.KeyboardEvent) => {
    const rows = rowsOf(group.id);
    const current = rows.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === 'Tab') {
      /* focus moving on is the person leaving the menu: closed, and where they were going keeps it */
      close();
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      stepGroup(group.id, event.key === 'ArrowRight' ? 1 : -1);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    focusRow(group.id, event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
      : menuStep(current, event.key === 'ArrowUp' ? -1 : 1, rows.length));
  };

  return (
    <div data-app-menu-bar role="menubar" aria-label="HHAIStudio" className={styles.bar}>
      {groups.map((group) => (
        <Popover key={group.id} open={open === group.id} layer={layer}
          onOpenChange={(next) => { if (!next) setOpen((cur) => (cur === group.id ? null : cur)); }}
          onEscapeKeyDown={(event) => { event.stopPropagation(); close(true); }}
          trigger={(
            <button ref={(el) => { triggers.current.set(group.id, el); }} type="button" role="menuitem"
              data-menu-group={group.id}
              aria-haspopup="menu" aria-expanded={open === group.id} aria-label={group.label}
              className={`${styles.trigger} ${open === group.id ? styles.triggerOpen : ''}`}
              onClick={(event) => { event.stopPropagation(); setOpen(open === group.id ? null : group.id); }}
              onPointerEnter={() => { if (open && open !== group.id) setOpen(group.id); }}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                event.preventDefault();
                event.stopPropagation();
                openAt(group.id, event.key === 'ArrowUp');
              }}>
              {group.label}
            </button>
          )}>
          <div ref={(el) => { panels.current.set(group.id, el); }} data-app-menu-panel={group.id} role="menu"
            aria-label={group.label} className={styles.menu} onKeyDown={panelKeyDown(group)}>
            {group.items.map((entry) => 'heading' in entry ? (
              <div key={entry.id} role="heading" aria-level={3} className={styles.heading}>{entry.heading}</div>
            ) : isItem(entry) ? (() => {
              /* a group with a tick in it gives every row the tick's column, so the labels line up */
              const ticking = group.items.some((other) => isItem(other) && other.checked !== undefined);
              return (
                <button key={entry.id} type="button" tabIndex={-1} aria-disabled={entry.disabled ? true : undefined}
                  data-menu-item={entry.id}
                  role={entry.checked === undefined ? 'menuitem' : 'menuitemradio'}
                  aria-checked={entry.checked === undefined ? undefined : entry.checked}
                  className={styles.row}
                  onPointerEnter={(event) => { if (!entry.disabled) (event.currentTarget as HTMLButtonElement).focus({ preventScroll: true }); }}
                  onClick={(event) => {
                    if (entry.disabled || !entry.run) return;
                    close(event.detail === 0);
                    entry.run();
                  }}>
                  {ticking ? <span aria-hidden className={styles.tick}>{entry.checked ? <Check size={12} strokeWidth={2.6} /> : null}</span> : null}
                  <span className={styles.label}>{entry.label}</span>
                  {entry.shortcut ? <span className={styles.shortcut}>{entry.shortcut}</span> : null}
                </button>
              );
            })() : <div key={entry.id} role="separator" className={styles.separator} />)}
          </div>
        </Popover>
      ))}
    </div>
  );
}
