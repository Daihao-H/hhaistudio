/**
 * The crossfades the player actually applies, drawn over the clips of a track row: two ramps crossing over each
 * overlap (the outgoing clip's fade-out, the incoming clip's fade-in) and a faint band for the overlap itself.
 *
 * The root takes no press at all, so move, trim, fade dots, volume, transitions and the pen keep every hit they had.
 * The things that do take one are the two small hot squares at the ends of the ramps (`data-crossfade-handle`), the
 * tension dot at each ramp's middle (`data-crossfade-dot`, dragged up and down to shape it), and only while the
 * matching callback is given (select tool, an editable film): dragging a hand writes both clips' fades
 * (lib/crossfade-view `rampFadeEdits`), dragging a dot their curves (`rampCurveEdits`). An overlap too narrow for the
 * two squares gets one hand over the whole band instead (`data-crossfade-band-handle`), a few px in from the clips'
 * trim edges so those keep their press; dragging it sets both sides together (`bandFadeEdits`). The ramps are the
 * points `trackCrossfades`' curve works out (lib/crossfade-view `rampPointsOf`): an authored fade stacked on the
 * overlap shows as the longer ramp the runtime really plays, not as the bare overlap. A pair whose two tensions
 * differ is drawn dashed — the ramps no longer complement each other (⌃ unlinked them).
 *
 * `controls` (timeline preference `crossfadeControls`, ⇧F) takes the controls away, not the drawing: off, the ramps
 * and the band are still painted exactly as before — they are the fade the player plays — and only the hands, the
 * tension dots and their menus and double clicks are left out.
 */
import { rampBandOf, rampDotOf, rampHandlesOf, rampPointsOf, type RampEdge, type TrackCrossfade } from '@/lib/crossfade-view';
import type { FadeEdge } from '@/lib/clip-fade';

/** A ramp handle's hit square (px) and how far its centre sits in from the top or bottom of the row. */
const HANDLE_PX = 12;
const HANDLE_INSET = 5;
/** A band hand's vertical inset (px): the row's top and bottom edges stay the clips' own. */
const BAND_INSET = 4;
/** A tension dot's diameter (px). */
const DOT_PX = 9;
/** The crossing grip sits just inside a row's top edge, at the overlap's middle; too narrow a band gets none. */
const SHIFT_PX = 8;
const SHIFT_MIN_PX = 40;

export function CrossfadeOverlay({
  crossfades, pxPerMs, width, height, fromPx, toPx, markedKeys, controls = true, onRampDown, onCurveDown, onCurveMenu, onCurveReset, onShiftDown, unlinkedLabel,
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
  /** Whether the controls (hands, tension dots and their menus) are drawn; off, only the ramps and the band are. */
  controls?: boolean;
  /** A ramp handle pressed; absent: the overlay is display only (no handles at all). */
  onRampDown?: (event: React.PointerEvent, crossfade: TrackCrossfade, edge: RampEdge) => void;
  /** A tension dot (at a ramp's middle) pressed; absent: no dots. */
  onCurveDown?: (event: React.PointerEvent, crossfade: TrackCrossfade, edge: FadeEdge) => void;
  /** A tension dot's context menu; absent: no menu. */
  onCurveMenu?: (event: React.MouseEvent, crossfade: TrackCrossfade, edge: FadeEdge) => void;
  /** A tension dot double-clicked (or ⌥-clicked): back to straight ramps. */
  onCurveReset?: (crossfade: TrackCrossfade, edge: FadeEdge) => void;
  /** The grip at an overlap's middle pressed: dragged horizontally it moves the crossing along the time axis. */
  onShiftDown?: (event: React.PointerEvent, crossfade: TrackCrossfade) => void;
  /** What a pair whose two tensions differ says: the ramps no longer complement each other (⌃ unlinks them). */
  unlinkedLabel?: string;
}) {
  if (!(pxPerMs > 0) || !(height > 0) || !crossfades.length) return null;
  const shown = crossfades.filter((crossfade) => {
    const left = crossfade.startMs * pxPerMs;
    const right = crossfade.endMs * pxPerMs;
    return right >= fromPx && left <= toPx;
  });
  if (!shown.length) return null;
  const down = onRampDown;
  const dotDown = onCurveDown;
  const shiftDown = onShiftDown;
  /** A ramp's path across the overlap, read from the curve `trackCrossfades` hands over: the overlay maps it, nothing more. */
  const pathOf = (crossfade: TrackCrossfade, edge: FadeEdge, left: number, right: number): string => {
    const pts = rampPointsOf(crossfade, edge);
    const top = (1 - Math.min(1, crossfade.fadeMs / Math.max(1, edge === 'out' ? crossfade.outMs : crossfade.inMs))) * height;
    if (!pts) return edge === 'out' ? `M${left} ${top} L${right} ${height}` : `M${left} ${height} L${right} ${top}`;
    return pts.map(({ t, gain }, i) => `${i ? 'L' : 'M'}${left + t * (right - left)} ${(1 - gain) * height}`).join(' ');
  };
  return (
    <div data-crossfade-overlay="" data-crossfade-controls={controls ? '1' : '0'} className="pointer-events-none absolute inset-0 z-[14]">
      <svg
        aria-hidden
        className="pointer-events-none absolute inset-0 h-full w-full"
        viewBox={`0 0 ${Math.max(1, width)} ${Math.max(1, height)}`}
        preserveAspectRatio="none"
      >
        {shown.map((crossfade) => {
          const left = Math.round(crossfade.startMs * pxPerMs);
          const right = Math.max(left + 1, Math.round(crossfade.endMs * pxPerMs));
          /* the two tensions differ: ⌃ unlinked the pair, and the ramps are no longer complements */
          const unlinked = crossfade.curve[0] !== crossfade.curve[1];
          return (
            <g key={crossfade.key} data-crossfade-unlinked={unlinked ? '1' : undefined}>
              {/* the overlap: the part both clips play at once */}
              <rect
                data-crossfade-band=""
                x={left} y={0} width={right - left} height={height}
                fill="var(--accent)" opacity="0.1"
              />
              <path
                data-crossfade-ramp="out"
                d={pathOf(crossfade, 'out', left, right)}
                fill="none" stroke="var(--accent)" strokeOpacity="0.7" strokeWidth="1.5"
                strokeDasharray={unlinked ? '3 3' : undefined}
                vectorEffect="non-scaling-stroke"
              />
              <path
                data-crossfade-ramp="in"
                d={pathOf(crossfade, 'in', left, right)}
                fill="none" stroke="var(--accent)" strokeOpacity="0.7" strokeWidth="1.5"
                strokeDasharray={unlinked ? '3 3' : undefined}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}
      </svg>
      {/* the two hands on the ramps: tiny squares just inside the row's top (out) and bottom (in), only on a wide
          enough overlap and when no authored mark already sits on the pair. Too narrow for two, the overlap band
          itself is one hand (a few px in from the trim edges, which keep their press) */}
      {controls && down ? shown.flatMap((crossfade) => {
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
      {/* the crossing's own grip at the overlap's middle, just inside the row's top edge: dragged sideways it moves
          both ends of the overlap together (the ramp handles at the ends change only the fade lengths, the dots only
          the tensions). A narrow band gets no grip — there is no room for a third hand there. */}
      {controls && shiftDown ? shown.flatMap((crossfade) => {
        if (markedKeys?.has(crossfade.key)) return [];
        const left = crossfade.startMs * pxPerMs;
        const right = crossfade.endMs * pxPerMs;
        if (right - left < SHIFT_MIN_PX) return [];
        return [(
          <span key={`${crossfade.key}:shift`} role="presentation"
            data-crossfade-shift=""
            title="Drag to move the crossfade along the timeline"
            className="pointer-events-auto absolute z-[3] -translate-x-1/2 cursor-ew-resize rounded-[2px] border border-[var(--accent)] bg-[var(--background)] hover:bg-[var(--accent)]/30"
            style={{ left: (left + right) / 2, top: 2, width: SHIFT_PX, height: 6 }}
            onPointerDown={(event) => shiftDown(event, crossfade)}
          />
        )];
      }) : null}
      {/* the tension dots at the ramps' middles: dragged up and down they shape the ramps (one dot per side, linked
          while the two tensions agree); right-click opens the curve menu, a double click (or ⌥-click) straightens them */}
      {controls && dotDown ? shown.flatMap((crossfade) => (['out', 'in'] as const).flatMap((edge) => {
        const dot = rampDotOf(crossfade, edge);
        if (!dot) return [];
        const marked = markedKeys?.has(crossfade.key);
        if (marked) return [];
        const unlinked = crossfade.curve[0] !== crossfade.curve[1];
        const x = (crossfade.startMs + (crossfade.endMs - crossfade.startMs) * dot.t) * pxPerMs;
        return [(
          <span key={`${crossfade.key}:dot:${edge}`} role="presentation"
            data-crossfade-dot={edge}
            data-crossfade-dot-unlinked={unlinked ? '1' : undefined}
            title={unlinked ? unlinkedLabel : undefined}
            aria-label={unlinked ? unlinkedLabel : undefined}
            className="pointer-events-auto absolute z-[2] -translate-x-1/2 -translate-y-1/2 cursor-ns-resize rounded-full border border-[var(--accent)] bg-[var(--background)] hover:bg-[var(--accent)]/30"
            style={{ left: x, top: (1 - dot.gain) * height, width: DOT_PX, height: DOT_PX }}
            onPointerDown={(event) => dotDown(event, crossfade, edge)}
            onDoubleClick={() => onCurveReset?.(crossfade, edge)}
            onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); onCurveMenu?.(event, crossfade, edge); }}
          />
        )];
      })) : null}
    </div>
  );
}
