/**
 * The guides over the picture: the safe areas a broadcast's title and action live in, and the rule of thirds.
 *
 * They are drawn in Studio's own page, over the picture, never inside the film's frame: an export renders film.html in
 * a browser of its own (src/render.mjs) and carries none of them. They are also marked `data-capture-hide`, the one
 * mark the desktop shell hides while it takes a picture of the viewer (apps/desktop/shell/bridge.ts), so the picture the
 * agent is shown carries none of them either.
 *
 * The picture's box is the film's stage, so the areas are the same fractions of it as they are on a broadcast screen:
 * the title safe area is 90% of the picture, the action safe area 93%.
 */

/** Which guides are drawn. */
export type GuideSet = {
  /** The 90% title safe area. */
  title: boolean;
  /** The 93% action safe area. */
  action: boolean;
  /** The rule of thirds. */
  thirds: boolean;
};

/** None of them: the picture is the picture. */
export const NO_GUIDES: GuideSet = { title: false, action: false, thirds: false };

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
        <div data-guide="action" className="absolute rounded-[2px] border border-white/45" style={{ inset: ACTION_INSET }} />
      ) : null}
      {title ? (
        <div data-guide="title" className="absolute rounded-[2px] border border-white/70" style={{ inset: TITLE_INSET }} />
      ) : null}
      {thirds ? (
        <>
          <div data-guide="thirds-v1" className="absolute inset-y-0 w-px bg-white/40" style={{ left: '33.3333%' }} />
          <div data-guide="thirds-v2" className="absolute inset-y-0 w-px bg-white/40" style={{ left: '66.6667%' }} />
          <div data-guide="thirds-h1" className="absolute inset-x-0 h-px bg-white/40" style={{ top: '33.3333%' }} />
          <div data-guide="thirds-h2" className="absolute inset-x-0 h-px bg-white/40" style={{ top: '66.6667%' }} />
        </>
      ) : null}
    </div>
  );
}
