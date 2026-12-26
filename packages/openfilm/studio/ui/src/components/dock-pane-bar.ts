/**
 * The shared styling for the bar at the top of each of the workspace's three panes; the side
 * pane's bar is the original, and the viewer and inspector bars follow it.
 *
 * If any one pane changes its font size, colors, button box or spacing, the three bars stop
 * lining up, so the styles live in one place.
 */
export const PANE_BAR = 'flex h-10 shrink-0 items-center gap-1 px-1.5';
export const PANE_TITLE = 'min-w-0 truncate text-[12px] font-medium text-[var(--text-muted)]';
/**
 * Every icon button keeps its 22 px look but reaches 24 px of hit area: one extra pixel on each side comes from a
 * pseudo-element, so the visible box (and the bars' spacing) does not move. 24 px is the floor this UI holds itself
 * to — the Apple HIG control minimum is 20 pt, and a 22 px box next to a 14 px glyph invites mis-clicks.
 */
export const HIT_24 = "relative after:absolute after:-inset-[1px] after:content-['']";
export const PANE_BTN =
  `flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] ${HIT_24}`;
export const PANE_BTN_ON = 'bg-[var(--bg-hover)] text-[var(--text)]';
export const PANE_ICON = 14;
/** The viewer's two panel switches (assets, inspector): the buttons a person reaches for most, one size up. */
export const PANE_TOGGLE = PANE_BTN.replace('h-[22px] w-[22px]', 'h-7 w-7');
export const PANE_TOGGLE_ICON = 16;
