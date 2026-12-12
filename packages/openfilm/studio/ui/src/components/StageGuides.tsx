/**
 * The guides over the picture: the safe areas a broadcast's title and action live in, and the rule of thirds.
 *
 * They are drawn in Studio's own page, over the picture, never inside the film's frame: an export renders film.html in
 * a browser of its own (src/render.mjs) and carries none of them. They are also marked `data-capture-hide`, the one
 * mark the desktop shell hides while it takes a picture of the viewer (apps/desktop/shell/bridge.ts), so the picture the
 * agent is shown carries none of them.
 *
 * The picture's box is the film's stage, so the areas are the same fractions of it as they are on a broadcast screen:
 * the title safe area is 90% of the picture, the action safe area 93%.
 *
 * Their ink is the theme's (`--guide-thirds`, `--guide-action`, `--guide-title` in globals.css): dark lines in the light
 * theme, where a film is often brighter than the panel, and bright ones in dark and Cyber Purple. The title safe area is
 * the heavier line of the two — 2px against the action safe area's 1px — and both carry a 1px halo of the opposite ink
 * (`--guide-halo`): a white line over white footage, or a dark one over a night shot, still reads as a line. The ink is
 * marked `!` because globals.css gives every element `border-color: var(--border)` outside the utilities layer: without
 * it the two areas were drawn in that 8%-opaque hairline, whatever their own colours said. Which guides are drawn is
 * the person's choice and on by default (lib/guide-prefs).
 */
import type { GuideSet } from '@/lib/guide-prefs';

/** The title safe area's inset: 90% of the picture is left on each side. */
const TITLE_INSET = '5%';
/** The action safe area's inset: 93% of the picture is left on each side. */
const ACTION_INSET = '3.5%';

export function StageGuides({ title = false, action = false, thirds = false }: Partial<GuideSet>) {
  if (!title && !action && !thirds) return null;
  return (
    <div
      data-stage-guides=""
      /* the one mark the app's picture of the viewer hides: these lines are the editor's, not the film's */
      data-capture-hide=""
      aria-hidden
      className="pointer-events-none absolute inset-0 z-[3]"
    >
      {action ? (
        <div
          data-guide="action"
          className="absolute rounded-[2px] border !border-[var(--guide-action)]"
          style={{ inset: ACTION_INSET, boxShadow: '0 0 0 1px var(--guide-halo)' }}
        />
      ) : null}
      {title ? (
        <div
          data-guide="title"
          className="absolute rounded-[2px] border-2 !border-[var(--guide-title)]"
          style={{ inset: TITLE_INSET, boxShadow: '0 0 0 1px var(--guide-halo)' }}
        />
      ) : null}
      {thirds ? (
        <>
          <div data-guide="thirds-v1" className="absolute inset-y-0 w-px bg-[var(--guide-thirds)]" style={{ left: '33.3333%' }} />
          <div data-guide="thirds-v2" className="absolute inset-y-0 w-px bg-[var(--guide-thirds)]" style={{ left: '66.6667%' }} />
          <div data-guide="thirds-h1" className="absolute inset-x-0 h-px bg-[var(--guide-thirds)]" style={{ top: '33.3333%' }} />
          <div data-guide="thirds-h2" className="absolute inset-x-0 h-px bg-[var(--guide-thirds)]" style={{ top: '66.6667%' }} />
        </>
      ) : null}
    </div>
  );
}
