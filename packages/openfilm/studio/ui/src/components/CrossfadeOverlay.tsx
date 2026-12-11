/**
 * The crossfades the player actually applies, drawn over the clips of a track row: two ramps crossing over each
 * overlap (the outgoing clip's fade-out, the incoming clip's fade-in) and a faint band for the overlap itself.
 *
 * The root takes no press at all, so move, trim, fade dots, volume, transitions and the pen keep every hit they had.
 * The only things that do take one are the two small hot squares at the ends of the ramps (`data-crossfade-handle`),
 * and only while `onRampDown` is given (select tool, an editable film): dragging one writes both clips' fades
 * (lib/crossfade-view `rampFadeEdits`). An overlap too narrow for the two squares gets one hand over the whole band
 * instead (`data-crossfade-band-handle`), a few px in from the clips' trim edges so those keep their press; dragging
 * it sets both sides together (`bandFadeEdits`). The ramps are sized by the effective fades (lib/crossfade-view): an
 * authored fade stacked on the overlap shows as the longer ramp the runtime really plays, not as the bare overlap.
 */
import { rampBandOf, rampHandlesOf, type RampEdge, type TrackCrossfade } from '@/lib/crossfade-view';

/** A ramp handle's hit square (px) and how far its centre sits in from the top or bottom of the row. */
const HANDLE_PX = 12;
const HANDLE_INSET = 5;
/** A band hand's vertical inset (px): the row's top and bottom edges stay the clips' own. */
const BAND_INSET = 4;

export function CrossfadeOverlay({
  crossfades, pxPerMs, width, height, fromPx, toPx, markedKeys, onRampDown,
}: {
  /** The crossfades drawn on this row (already narrowed to its clips). */
  crossfades: readonly TrackCrossfade[];
  pxPerMs: number;
  /** The row's full width, px. */
  width: number;
  /** The row's height, px. */
  height: number;
  /** The thumbnail window, px: a crossfade wholly outside it is not drawn, as clips are not. */
  fromPx: number;
  toPx: number;
  /** The pairs an authored transition mark already owns (its key `a|b`): no ramp handles there. */
  markedKeys?: ReadonlySet<string>;
  /** A ramp handle pressed; absent: the overlay is display only (no handles at all). */
  onRampDown?: (event: React.PointerEvent, crossfade: TrackCrossfade, edge: RampEdge) => void;
}) {
  if (!(pxPerMs > 0) || !(height > 0) || !crossfades.length) return null;
  const shown = crossfades.filter((crossfade) => {
    const left = crossfade.startMs * pxPerMs;
    const right = crossfade.endMs * pxPerMs;
    return right >= fromPx && left <= toPx;
  });
  if (!shown.length) return null;
  const down = onRampDown;
  return (
    <div data-crossfade-overlay="" className="pointer-events-none absolute inset-0 z-[14]">
      <svg
        aria-hidden
        className="pointer-events-none absolute inset-0 h-full w-full"
        viewBox={`0 0 ${Math.max(1, width)} ${Math.max(1, height)}`}
        preserveAspectRatio="none"
      >
        {shown.map((crossfade) => {
          const left = Math.round(crossfade.startMs * pxPerMs);
          const right = Math.max(left + 1, Math.round(crossfade.endMs * pxPerMs));
          /* where each ramp sits at the overlap's start and end, by the fade the clip really plays */
          const outTop = (1 - Math.min(1, crossfade.fadeMs / Math.max(1, crossfade.outMs))) * height;
          const inTop = (1 - Math.min(1, crossfade.fadeMs / Math.max(1, crossfade.inMs))) * height;
          return (
            <g key={crossfade.key}>
              {/* the overlap: the part both clips play at once */}
              <rect
                data-crossfade-band=""
                x={left} y={0} width={right - left} height={height}
                fill="var(--accent)" opacity="0.1"
              />
              <path
                data-crossfade-ramp="out"
                d={`M${left} ${outTop} L${right} ${height}`}
                fill="none" stroke="var(--accent)" strokeOpacity="0.7" strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
              <path
                data-crossfade-ramp="in"
                d={`M${left} ${height} L${right} ${inTop}`}
                fill="none" stroke="var(--accent)" strokeOpacity="0.7" strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}
      </svg>
      {/* the two hands on the ramps: tiny squares just inside the row's top (out) and bottom (in), only on a wide
          enough overlap and when no authored mark already sits on the pair. Too narrow for two, the overlap band
          itself is one hand (a few px in from the trim edges, which keep their press) */}
      {down ? shown.flatMap((crossfade) => {
        const marked = markedKeys?.has(crossfade.key);
        const handles = rampHandlesOf(crossfade, pxPerMs, { marked });
        if (handles.length) {
          return handles.map(({ edge, x }) => (
            <span key={`${crossfade.key}:${edge}`} role="presentation"
              data-crossfade-handle={edge}
              className="pointer-events-auto absolute z-[1] -translate-x-1/2 -translate-y-1/2 cursor-ew-resize rounded-full hover:bg-[var(--accent)]/25"
              style={{
                left: x,
                top: edge === 'out' ? HANDLE_INSET : height - HANDLE_INSET,
                width: HANDLE_PX,
                height: HANDLE_PX,
              }}
              onPointerDown={(event) => down(event, crossfade, edge)}
            />
          ));
        }
        const band = rampBandOf(crossfade, pxPerMs, { marked });
        return band ? [(
          <span key={`${crossfade.key}:band`} role="presentation"
            data-crossfade-band-handle=""
            className="pointer-events-auto absolute z-[1] cursor-ew-resize rounded-[3px] bg-[var(--accent)]/15 hover:bg-[var(--accent)]/25"
            style={{
              left: band.x,
              top: BAND_INSET,
              width: band.width,
              height: Math.max(2, height - BAND_INSET * 2),
            }}
            onPointerDown={(event) => down(event, crossfade, 'both')}
          />
        )] : [];
      }) : null}
    </div>
  );
}
