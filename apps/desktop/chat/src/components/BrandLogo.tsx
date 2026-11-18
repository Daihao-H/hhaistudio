'use client';

import brandLogo from '@/assets/brand-logo.png';

/*
 * HHAIStudio's mark: the app icon (R1「波形剪切版」) — a black rounded plate with a white sound
 * wave, cut by a slanted gap near the right with the AI landing point above it. One PNG for every
 * theme: the plate reads on light chrome and its white wave reads on dark. The old inline playhead
 * SVG followed the text color; the brand is the plate now, so the image is the mark.
 *
 * The wave is wide and only fills ~36% of the plate's height, so it reads well from 48px up and
 * looks thin below that. A small-size variant (the wave at ~60% of the plate's height) is wanted
 * for the smaller spots; the business has to draw it (do not re-draw it here).
 */
export function BrandLogo({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <img
      src={brandLogo}
      width={size}
      height={size}
      alt="HHAIStudio"
      className={`block shrink-0 ${className ?? ''}`.trim()}
      draggable={false}
    />
  );
}
