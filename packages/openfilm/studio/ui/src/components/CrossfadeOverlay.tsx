/**
 * The crossfades the player actually applies, drawn over the clips of a track row: two ramps crossing over each
 * overlap (the outgoing clip's fade-out, the incoming clip's fade-in) and a faint band for the overlap itself.
 *
 * Read-only, like the curve overlay: the root takes no press at all, so move, trim, fade dots, volume, transitions
 * and the pen keep every hit they had. The ramps are sized by the effective fades (lib/crossfade-view): an authored
 * fade stacked on the overlap shows as the longer ramp the runtime really plays, not as the bare overlap.
 */
import type { TrackCrossfade } from '@/lib/crossfade-view';

export function CrossfadeOverlay({
  crossfades, pxPerMs, width, height, fromPx, toPx,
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
}) {
  if (!(pxPerMs > 0) || !(height > 0) || !crossfades.length) return null;
  const shown = crossfades.filter((crossfade) => {
    const left = crossfade.startMs * pxPerMs;
    const right = crossfade.endMs * pxPerMs;
    return right >= fromPx && left <= toPx;
  });
  if (!shown.length) return null;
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
    </div>
  );
}
